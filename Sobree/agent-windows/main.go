package main

import (
	"bytes"
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

const (
	pairingTokenHeader = "X-Mango-Agent-Token"
	defaultListenAddr  = "127.0.0.1:47821"
	defaultApiBaseURL  = "http://localhost:4000"
	tunnelIfaceName    = "mango0"

	ProviderWireGuard = "WIREGUARD"
	ProviderFortinet  = "FORTINET"
	ProviderCisco     = "CISCO"
)

var defaultVersion = "2.0.0"

// TunnelConfig holds the tunnel configuration applied by TunnelRunner / WireGuardRunner.
type TunnelConfig struct {
	ProviderType     string
	InterfaceName    string
	PrivateKeyB64    string
	AssignedIP       string
	ServerPublicKey  string
	ServerEndpoint   string
	AllowedIPs       []string
	DNS              []string
	Username         string
	EphemeralSecret  string
	AuthGroup        string
	ServerCertDigest string
}

// WireGuardRunner abstracts local tunnel activation/teardown (WireGuard, Fortinet, Cisco).
type WireGuardRunner interface {
	Activate(ctx context.Context, cfg TunnelConfig) error
	Deactivate(ctx context.Context, interfaceName string) error
}

// TunnelRunner aliases WireGuardRunner for multi-provider tunnel drivers.
type TunnelRunner = WireGuardRunner

type commandExecFunc func(ctx context.Context, name string, args ...string) ([]byte, error)
type commandExecWithStdinFunc func(ctx context.Context, stdinData string, name string, args ...string) ([]byte, error)

func defaultCommandExec(ctx context.Context, name string, args ...string) ([]byte, error) {
	return exec.CommandContext(ctx, name, args...).CombinedOutput()
}

func defaultCommandExecWithStdin(ctx context.Context, stdinData string, name string, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	if stdinData != "" {
		cmd.Stdin = strings.NewReader(stdinData)
	}
	return cmd.CombinedOutput()
}

func tunnelConfigPath(baseDir, interfaceName string) string {
	if strings.TrimSpace(baseDir) == "" {
		baseDir = os.TempDir()
	}
	return filepath.Join(baseDir, "mango-vpn", interfaceName+".conf")
}

func writeTunnelConfigFile(baseDir string, cfg TunnelConfig) (string, error) {
	confPath := tunnelConfigPath(baseDir, cfg.InterfaceName)
	if err := os.MkdirAll(filepath.Dir(confPath), 0o700); err != nil {
		return "", err
	}
	allowed := strings.Join(cfg.AllowedIPs, ", ")
	if allowed == "" {
		allowed = "10.13.13.0/24"
	}
	dns := strings.Join(cfg.DNS, ", ")
	content := fmt.Sprintf("[Interface]\nPrivateKey = %s\nAddress = %s/32\n", cfg.PrivateKeyB64, cfg.AssignedIP)
	if dns != "" {
		content += fmt.Sprintf("DNS = %s\n", dns)
	}
	content += fmt.Sprintf("\n[Peer]\nPublicKey = %s\nEndpoint = %s\nAllowedIPs = %s\nPersistentKeepalive = 25\n",
		cfg.ServerPublicKey, cfg.ServerEndpoint, allowed)

	if err := os.WriteFile(confPath, []byte(content), 0o600); err != nil {
		return "", err
	}
	return confPath, nil
}

type windowsWireGuardRunner struct {
	BaseDir string
	Exec    commandExecFunc
}

func (r windowsWireGuardRunner) execFn() commandExecFunc {
	if r.Exec != nil {
		return r.Exec
	}
	return defaultCommandExec
}

func (r windowsWireGuardRunner) Activate(ctx context.Context, cfg TunnelConfig) error {
	confPath, err := writeTunnelConfigFile(r.BaseDir, cfg)
	if err != nil {
		return err
	}
	out, err := r.execFn()(ctx, "wireguard.exe", "/installtunnelservice", confPath)
	if err != nil {
		_ = os.Remove(confPath)
		return fmt.Errorf("wireguard.exe install failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (r windowsWireGuardRunner) Deactivate(ctx context.Context, interfaceName string) error {
	confPath := tunnelConfigPath(r.BaseDir, interfaceName)
	out, err := r.execFn()(ctx, "wireguard.exe", "/uninstalltunnelservice", interfaceName)
	_ = os.Remove(confPath)
	if err != nil {
		return fmt.Errorf("wireguard.exe uninstall failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

type linuxWireGuardRunner struct {
	BaseDir string
	Exec    commandExecFunc
}

func (r linuxWireGuardRunner) execFn() commandExecFunc {
	if r.Exec != nil {
		return r.Exec
	}
	return defaultCommandExec
}

func (r linuxWireGuardRunner) Activate(ctx context.Context, cfg TunnelConfig) error {
	confPath, err := writeTunnelConfigFile(r.BaseDir, cfg)
	if err != nil {
		return err
	}
	out, err := r.execFn()(ctx, "wg-quick", "up", confPath)
	if err != nil {
		_ = os.Remove(confPath)
		return fmt.Errorf("wg-quick up failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (r linuxWireGuardRunner) Deactivate(ctx context.Context, interfaceName string) error {
	confPath := tunnelConfigPath(r.BaseDir, interfaceName)
	target := interfaceName
	if _, statErr := os.Stat(confPath); statErr == nil {
		target = confPath
	}
	out, err := r.execFn()(ctx, "wg-quick", "down", target)
	_ = os.Remove(confPath)
	if err != nil {
		return fmt.Errorf("wg-quick down failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

type openConnectRunner struct {
	Protocol string
	GOOS     string
	Exec     commandExecWithStdinFunc
}

func (r openConnectRunner) execFn() commandExecWithStdinFunc {
	if r.Exec != nil {
		return r.Exec
	}
	return defaultCommandExecWithStdin
}

func (r openConnectRunner) Activate(ctx context.Context, cfg TunnelConfig) error {
	endpoint := strings.TrimSpace(cfg.ServerEndpoint)
	username := strings.TrimSpace(cfg.Username)
	secret := cfg.EphemeralSecret
	if endpoint == "" || username == "" || secret == "" {
		return fmt.Errorf("openconnect requires serverEndpoint, username, and ephemeralSecret")
	}

	proto := strings.TrimSpace(r.Protocol)
	if proto == "" {
		if strings.EqualFold(cfg.ProviderType, ProviderFortinet) {
			proto = "fortinet"
		} else {
			proto = "anyconnect"
		}
	}

	args := []string{
		"--protocol=" + proto,
		"--non-inter",
		"--passwd-on-stdin",
		"--user=" + username,
	}
	if strings.TrimSpace(cfg.AuthGroup) != "" {
		args = append(args, "--authgroup="+strings.TrimSpace(cfg.AuthGroup))
	}
	if strings.TrimSpace(cfg.ServerCertDigest) != "" {
		args = append(args, "--servercert="+strings.TrimSpace(cfg.ServerCertDigest))
	}
	if strings.TrimSpace(cfg.InterfaceName) != "" {
		args = append(args, "--interface="+strings.TrimSpace(cfg.InterfaceName))
	}
	args = append(args, endpoint)

	out, err := r.execFn()(ctx, secret+"\n", "openconnect", args...)
	if err != nil {
		return fmt.Errorf("openconnect (%s) failed: %v (%s)", proto, err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (r openConnectRunner) Deactivate(ctx context.Context, _ string) error {
	goos := strings.TrimSpace(r.GOOS)
	if goos == "" {
		goos = runtime.GOOS
	}
	if goos == "windows" {
		out, err := r.execFn()(ctx, "", "taskkill", "/IM", "openconnect.exe", "/F")
		if err != nil {
			return fmt.Errorf("openconnect taskkill failed: %v (%s)", err, strings.TrimSpace(string(out)))
		}
		return nil
	}
	out, err := r.execFn()(ctx, "", "pkill", "-SIGTERM", "-f", "openconnect")
	if err != nil {
		return fmt.Errorf("openconnect pkill failed: %v (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func defaultWireGuardRunnerForOS(goos string) WireGuardRunner {
	if goos == "linux" {
		return linuxWireGuardRunner{}
	}
	return windowsWireGuardRunner{}
}

func defaultPlatform(goos, goarch string) string {
	arch := goarch
	switch goarch {
	case "amd64":
		arch = "x64"
	case "arm64":
		arch = "arm64"
	}
	return goos + "-" + arch
}

func normalizeProviderType(raw string) (string, error) {
	trimmed := strings.ToUpper(strings.TrimSpace(raw))
	if trimmed == "" {
		return ProviderWireGuard, nil
	}
	switch trimmed {
	case ProviderWireGuard, ProviderFortinet, ProviderCisco:
		return trimmed, nil
	default:
		return "", fmt.Errorf("unsupported providerType %q: must be WIREGUARD, FORTINET, or CISCO", raw)
	}
}

func providerDisplayName(provider string) string {
	switch provider {
	case ProviderFortinet:
		return "Fortinet SSL-VPN"
	case ProviderCisco:
		return "Cisco AnyConnect"
	default:
		return "WireGuard"
	}
}

// AgentConfig configures the loopback Agent HTTP handler.
type AgentConfig struct {
	AllowedOrigins    []string
	PairingToken      string
	Version           string
	ApiBaseURL        string
	DeviceFingerprint string
	Hostname          string
	Platform          string
	HTTPClient        *http.Client
	WgRunner          WireGuardRunner
	ProviderRunners   map[string]TunnelRunner
	ConfigPath        string
	CACertPath        string
	ConfigLocked      bool
	ListenAddr        string
}

// TrayStatus is the deliberately limited status surface exposed to the local
// tray companion. It never contains the pairing token or private key material.
type TrayStatus struct {
	State          string `json:"state"`
	Version        string `json:"version"`
	AssignedIP     string `json:"assignedIp"`
	ProviderType   string `json:"providerType"`
	ServerEndpoint string `json:"serverEndpoint"`
	APIURL         string `json:"apiUrl"`
	TunnelActive   bool   `json:"tunnelActive"`
}

// Agent owns the HTTP handler and the lifecycle of the local tunnel.
type Agent struct {
	handler      http.Handler
	state        *agentState
	rc           *runtimeConfig
	disconnectFn func(context.Context) (string, error)
}

func (a *Agent) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	a.handler.ServeHTTP(w, r)
}

func (a *Agent) TraySnapshot() TrayStatus {
	a.state.mu.RLock()
	defer a.state.mu.RUnlock()
	a.rc.mu.RLock()
	apiURL := a.rc.apiBaseURL
	a.rc.mu.RUnlock()
	assignedIP, endpoint := "", ""
	if a.state.assignedIP != nil {
		assignedIP = *a.state.assignedIP
	}
	if a.state.serverEndpoint != nil {
		endpoint = *a.state.serverEndpoint
	}
	return TrayStatus{State: a.state.state, Version: a.state.version, AssignedIP: assignedIP,
		ProviderType: a.state.providerType, ServerEndpoint: endpoint, APIURL: apiURL,
		TunnelActive: a.state.state == "connected"}
}

func (a *Agent) Disconnect(ctx context.Context) (string, error) {
	return a.disconnectFn(ctx)
}

type agentState struct {
	mu             sync.RWMutex
	startedAt      time.Time
	version        string
	state          string
	providerType   string
	gatewayID      *string
	peerIdentity   *string
	privateKey     *ecdh.PrivateKey
	publicKeyB64   string
	sessionID      *string
	assignedIP     *string
	serverEndpoint *string
	allowedIPs     []string
	connectedSince *string
	bytesReceived  int64
	bytesSent      int64
	lastError      *string
}

type apiErrorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type apiErrorResponse struct {
	Success bool         `json:"success"`
	Error   apiErrorBody `json:"error"`
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, apiErrorResponse{
		Success: false,
		Error: apiErrorBody{
			Code:    code,
			Message: message,
		},
	})
}

func isOriginAllowed(origin string, allowed []string) bool {
	for _, item := range allowed {
		trimmed := strings.TrimSpace(item)
		if trimmed != "" && trimmed != "*" && trimmed == origin {
			return true
		}
	}
	return false
}

func setAllowedCorsAndPnaHeaders(w http.ResponseWriter, r *http.Request, origin string) {
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Vary", "Origin")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Mango-Agent-Token, Access-Control-Request-Private-Network")
	if r.Method == http.MethodOptions || strings.EqualFold(r.Header.Get("Access-Control-Request-Private-Network"), "true") {
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
	}
}

func generateCurve25519Keypair() (*ecdh.PrivateKey, string, error) {
	priv, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return nil, "", err
	}
	pubB64 := base64.StdEncoding.EncodeToString(priv.PublicKey().Bytes())
	return priv, pubB64, nil
}

// NewHandler creates the loopback HTTP handler enforcing strict Origin allowlisting,
// Chromium PNA preflight headers, and local pairing token authentication.
func NewAgent(cfg AgentConfig) *Agent {
	version := cfg.Version
	if version == "" {
		version = defaultVersion
	}
	apiBaseURL := strings.TrimRight(strings.TrimSpace(cfg.ApiBaseURL), "/")
	if apiBaseURL == "" {
		apiBaseURL = defaultApiBaseURL
	}
	platform := strings.TrimSpace(cfg.Platform)
	if platform == "" {
		platform = defaultPlatform(runtime.GOOS, runtime.GOARCH)
	}
	hostname := strings.TrimSpace(cfg.Hostname)
	if hostname == "" {
		h, err := os.Hostname()
		if err == nil && h != "" {
			hostname = h
		} else if runtime.GOOS == "linux" {
			hostname = "LINUX-CLIENT"
		} else {
			hostname = "WINDOWS-CLIENT"
		}
	}
	fingerprint := strings.TrimSpace(cfg.DeviceFingerprint)
	if fingerprint == "" {
		fingerprint = defaultDeviceFingerprint(hostname, platform)
	}
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		var err error
		httpClient, err = BuildHTTPClient(cfg.CACertPath)
		if err != nil {
			log.Printf("custom CA unavailable, using system client: %v", err)
			httpClient = &http.Client{Timeout: 15 * time.Second}
		}
	}
	wgRunner := cfg.WgRunner
	if wgRunner == nil {
		wgRunner = defaultWireGuardRunnerForOS(runtime.GOOS)
	}

	runnerFor := func(provider string) TunnelRunner {
		if cfg.ProviderRunners != nil {
			if r, ok := cfg.ProviderRunners[provider]; ok && r != nil {
				return r
			}
		}
		switch provider {
		case ProviderFortinet:
			return openConnectRunner{Protocol: "fortinet"}
		case ProviderCisco:
			return openConnectRunner{Protocol: "anyconnect"}
		default:
			return wgRunner
		}
	}

	priv, pubB64, err := generateCurve25519Keypair()
	if err != nil {
		log.Fatalf("failed to generate Curve25519 keypair: %v", err)
	}

	st := &agentState{
		startedAt:    time.Now().UTC(),
		version:      version,
		state:        "disconnected",
		providerType: ProviderWireGuard,
		privateKey:   priv,
		publicKeyB64: pubB64,
		allowedIPs:   []string{},
	}
	rc := &runtimeConfig{allowedOrigins: append([]string(nil), cfg.AllowedOrigins...), apiBaseURL: apiBaseURL, pairingToken: cfg.PairingToken, configLocked: cfg.ConfigLocked, hasBeenConfigured: len(cfg.AllowedOrigins) > 0, configPath: cfg.ConfigPath, listenAddr: cfg.ListenAddr, caCertPath: cfg.CACertPath, hostname: hostname, deviceFingerprint: fingerprint, platform: platform}

	mux := http.NewServeMux()
	pair := pairHandlers(rc)

	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		st.mu.RLock()
		uptime := int64(time.Since(st.startedAt).Seconds())
		tunnelActive := st.state == "connected"
		ver := st.version
		st.mu.RUnlock()

		rc.mu.RLock()
		locked := rc.configLocked
		rc.mu.RUnlock()
		writeJSON(w, http.StatusOK, map[string]any{
			"status":                     "ok",
			"service":                    "mango-agent-windows",
			"version":                    ver,
			"uptimeSeconds":              uptime,
			"tunnelActive":               tunnelActive,
			"platform":                   platform,
			"supportsInteractivePairing": true,
			"configLocked":               locked,
		})
	})

	requirePairing := func(next http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			provided := r.Header.Get(pairingTokenHeader)
			rc.mu.RLock()
			expected := rc.pairingToken
			rc.mu.RUnlock()
			if expected == "" || provided == "" || subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) != 1 {
				writeError(w, http.StatusUnauthorized, "INVALID_PAIRING_TOKEN", "Missing or invalid pairing token")
				return
			}
			next(w, r)
		}
	}

	mux.HandleFunc("GET /status", requirePairing(func(w http.ResponseWriter, _ *http.Request) {
		st.mu.RLock()
		defer st.mu.RUnlock()

		writeJSON(w, http.StatusOK, map[string]any{
			"state":          st.state,
			"version":        st.version,
			"publicKey":      st.publicKeyB64,
			"providerType":   st.providerType,
			"gatewayId":      st.gatewayID,
			"peerIdentity":   st.peerIdentity,
			"sessionId":      st.sessionID,
			"assignedIp":     st.assignedIP,
			"serverEndpoint": st.serverEndpoint,
			"allowedIps":     st.allowedIPs,
			"connectedSince": st.connectedSince,
			"bytesReceived":  st.bytesReceived,
			"bytesSent":      st.bytesSent,
			"lastError":      st.lastError,
		})
	}))

	notifyApiDisconnect := func(ctx context.Context, sessionID *string, peerID, provider string, gatewayID *string) {
		payload := map[string]any{
			"publicKey":         peerID,
			"deviceFingerprint": fingerprint,
		}
		if provider != "" && provider != ProviderWireGuard {
			payload["providerType"] = provider
			payload["peerIdentity"] = peerID
		}
		if gatewayID != nil && *gatewayID != "" {
			payload["gatewayId"] = *gatewayID
		}
		if sessionID != nil && *sessionID != "" {
			payload["sessionId"] = *sessionID
		}
		body, _ := json.Marshal(payload)
		rc.mu.RLock()
		currentAPI := rc.apiBaseURL
		rc.mu.RUnlock()
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, currentAPI+"/api/vpn/disconnect", bytes.NewReader(body))
		if err != nil {
			return
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := httpClient.Do(req)
		if err == nil {
			_ = resp.Body.Close()
		}
	}

	disconnect := func(ctx context.Context) (string, error) {
		st.mu.RLock()
		sessID, pubKey, peerID, activeProvider, gatewayID := st.sessionID, st.publicKeyB64, st.peerIdentity, st.providerType, st.gatewayID
		wasConnected := st.state == "connected"
		st.mu.RUnlock()
		if activeProvider == "" {
			activeProvider = ProviderWireGuard
		}
		effectiveID := pubKey
		if peerID != nil && *peerID != "" {
			effectiveID = *peerID
		}
		if wasConnected {
			if err := runnerFor(activeProvider).Deactivate(ctx, tunnelIfaceName); err != nil {
				errMsg := err.Error()
				st.mu.Lock()
				st.lastError = &errMsg
				st.mu.Unlock()
				return "", err
			}
			notifyApiDisconnect(ctx, sessID, effectiveID, activeProvider, gatewayID)
		}
		st.mu.Lock()
		st.state = "disconnected"
		st.providerType = ProviderWireGuard
		st.gatewayID = nil
		st.peerIdentity = nil
		st.sessionID = nil
		st.assignedIP = nil
		st.serverEndpoint = nil
		st.allowedIPs = []string{}
		st.connectedSince = nil
		st.bytesReceived = 0
		st.bytesSent = 0
		st.lastError = nil
		st.mu.Unlock()
		return fmt.Sprintf("%s tunnel disconnected", providerDisplayName(activeProvider)), nil
	}

	mux.HandleFunc("POST /connect", requirePairing(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Ticket       string `json:"ticket"`
			ProviderType string `json:"providerType,omitempty"`
			GatewayID    string `json:"gatewayId,omitempty"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeError(w, http.StatusBadRequest, "INVALID_JSON", "Request body must be valid JSON")
			return
		}
		ticket := strings.TrimSpace(req.Ticket)
		if ticket == "" {
			writeError(w, http.StatusBadRequest, "MISSING_TICKET", "Connect ticket is required")
			return
		}

		requestedProvider, err := normalizeProviderType(req.ProviderType)
		if err != nil {
			writeError(w, http.StatusBadRequest, "UNSUPPORTED_PROVIDER", err.Error())
			return
		}

		newPriv, newPubB64, err := generateCurve25519Keypair()
		if err != nil {
			writeError(w, http.StatusInternalServerError, "KEYGEN_FAILED", "Failed to generate Curve25519 keypair")
			return
		}

		st.mu.Lock()
		st.privateKey = newPriv
		st.publicKeyB64 = newPubB64
		st.providerType = requestedProvider
		st.state = "connecting"
		st.lastError = nil
		st.mu.Unlock()

		connectReqPayload := map[string]string{
			"ticket":            ticket,
			"deviceFingerprint": fingerprint,
			"hostname":          hostname,
			"agentVersion":      version,
			"platform":          platform,
		}
		if requestedProvider == ProviderWireGuard {
			connectReqPayload["publicKey"] = newPubB64
		}
		if strings.TrimSpace(req.ProviderType) != "" {
			connectReqPayload["providerType"] = requestedProvider
		}
		if gw := strings.TrimSpace(req.GatewayID); gw != "" {
			connectReqPayload["gatewayId"] = gw
		}

		apiPayload, _ := json.Marshal(connectReqPayload)
		rc.mu.RLock()
		currentAPI := rc.apiBaseURL
		rc.mu.RUnlock()
		apiReq, err := http.NewRequestWithContext(r.Context(), http.MethodPost, currentAPI+"/api/vpn/connect", bytes.NewReader(apiPayload))
		if err != nil {
			errMsg := err.Error()
			st.mu.Lock()
			st.state = "error"
			st.lastError = &errMsg
			st.mu.Unlock()
			writeError(w, http.StatusInternalServerError, "CONNECT_REQUEST_FAILED", errMsg)
			return
		}
		apiReq.Header.Set("Content-Type", "application/json")

		apiResp, err := httpClient.Do(apiReq)
		if err != nil {
			errMsg := fmt.Sprintf("Failed to reach control plane API: %v", err)
			st.mu.Lock()
			st.state = "error"
			st.lastError = &errMsg
			st.mu.Unlock()
			writeError(w, http.StatusBadGateway, "API_UNREACHABLE", errMsg)
			return
		}
		defer apiResp.Body.Close()

		if apiResp.StatusCode < 200 || apiResp.StatusCode >= 300 {
			var errBody struct {
				Error   json.RawMessage `json:"error"`
				Message string          `json:"message"`
			}
			_ = json.NewDecoder(apiResp.Body).Decode(&errBody)
			var errCode string
			if len(errBody.Error) > 0 {
				var obj struct {
					Code string `json:"code"`
				}
				_ = json.Unmarshal(errBody.Error, &obj)
				errCode = obj.Code
				if errCode == "" {
					_ = json.Unmarshal(errBody.Error, &errCode)
				}
			}
			errMsg := errBody.Message
			if errMsg == "" {
				errMsg = fmt.Sprintf("Control plane API returned HTTP %d", apiResp.StatusCode)
			}
			st.mu.Lock()
			st.state = "error"
			st.lastError = &errMsg
			st.mu.Unlock()
			code := "API_CONNECT_REJECTED"
			status := apiResp.StatusCode
			if status == http.StatusUpgradeRequired && (errCode == "AGENT_VERSION_OUTDATED" || errCode == "AGENT_VERSION_INACTIVE") {
				code = errCode
				status = http.StatusUpgradeRequired
			}
			writeError(w, status, code, errMsg)
			return
		}

		var connectData struct {
			SessionID       string   `json:"sessionId"`
			AssignedIP      string   `json:"assignedIp"`
			ServerPublicKey string   `json:"serverPublicKey"`
			ServerEndpoint  string   `json:"serverEndpoint"`
			AllowedIPs      []string `json:"allowedIps"`
			DNS             []string `json:"dns"`
			ConnectedAt     string   `json:"connectedAt"`
			ProviderType    string   `json:"providerType"`
			GatewayID       *string  `json:"gatewayId"`
			PeerIdentity    string   `json:"peerIdentity"`
			TunnelConfig    *struct {
				ProviderType     string  `json:"providerType"`
				ServerPublicKey  string  `json:"serverPublicKey"`
				Protocol         string  `json:"protocol"`
				Username         string  `json:"username"`
				EphemeralSecret  string  `json:"ephemeralSecret"`
				AuthGroup        *string `json:"authGroup"`
				ServerCertDigest *string `json:"serverCertDigest"`
			} `json:"tunnelConfig"`
		}
		if err := json.NewDecoder(apiResp.Body).Decode(&connectData); err != nil {
			errMsg := "Invalid response from control plane API"
			st.mu.Lock()
			st.state = "error"
			st.lastError = &errMsg
			st.mu.Unlock()
			writeError(w, http.StatusBadGateway, "INVALID_API_RESPONSE", errMsg)
			return
		}

		activeProvider := requestedProvider
		if strings.TrimSpace(connectData.ProviderType) != "" {
			if normalized, normErr := normalizeProviderType(connectData.ProviderType); normErr == nil {
				activeProvider = normalized
			}
		}
		activeIdentity := strings.TrimSpace(connectData.PeerIdentity)
		if activeIdentity == "" {
			activeIdentity = newPubB64
		}

		privB64 := base64.StdEncoding.EncodeToString(newPriv.Bytes())
		tunnelCfg := TunnelConfig{
			ProviderType:    activeProvider,
			InterfaceName:   tunnelIfaceName,
			PrivateKeyB64:   privB64,
			AssignedIP:      connectData.AssignedIP,
			ServerPublicKey: connectData.ServerPublicKey,
			ServerEndpoint:  connectData.ServerEndpoint,
			AllowedIPs:      connectData.AllowedIPs,
			DNS:             connectData.DNS,
		}
		if connectData.TunnelConfig != nil {
			if connectData.TunnelConfig.ServerPublicKey != "" {
				tunnelCfg.ServerPublicKey = connectData.TunnelConfig.ServerPublicKey
			}
			tunnelCfg.Username = connectData.TunnelConfig.Username
			tunnelCfg.EphemeralSecret = connectData.TunnelConfig.EphemeralSecret
			if connectData.TunnelConfig.AuthGroup != nil {
				tunnelCfg.AuthGroup = *connectData.TunnelConfig.AuthGroup
			}
			if connectData.TunnelConfig.ServerCertDigest != nil {
				tunnelCfg.ServerCertDigest = *connectData.TunnelConfig.ServerCertDigest
			}
		}

		if err := runnerFor(activeProvider).Activate(r.Context(), tunnelCfg); err != nil {
			errMsg := err.Error()
			sessID := connectData.SessionID
			notifyApiDisconnect(r.Context(), &sessID, activeIdentity, activeProvider, connectData.GatewayID)
			st.mu.Lock()
			st.state = "error"
			st.lastError = &errMsg
			st.mu.Unlock()
			errCode := "TUNNEL_ACTIVATE_FAILED"
			if activeProvider == ProviderWireGuard {
				errCode = "WIREGUARD_ACTIVATE_FAILED"
			}
			writeError(w, http.StatusInternalServerError, errCode, errMsg)
			return
		}

		sessID := connectData.SessionID
		assignedIP := connectData.AssignedIP
		endpoint := connectData.ServerEndpoint
		connectedSince := connectData.ConnectedAt
		if connectedSince == "" {
			connectedSince = time.Now().UTC().Format(time.RFC3339)
		}

		st.mu.Lock()
		st.state = "connected"
		st.providerType = activeProvider
		st.gatewayID = connectData.GatewayID
		st.peerIdentity = &activeIdentity
		st.publicKeyB64 = activeIdentity
		st.sessionID = &sessID
		st.assignedIP = &assignedIP
		st.serverEndpoint = &endpoint
		st.allowedIPs = connectData.AllowedIPs
		st.connectedSince = &connectedSince
		st.lastError = nil
		st.mu.Unlock()

		writeJSON(w, http.StatusOK, map[string]any{
			"success":        true,
			"message":        fmt.Sprintf("%s tunnel connected", providerDisplayName(activeProvider)),
			"state":          "connected",
			"providerType":   activeProvider,
			"gatewayId":      connectData.GatewayID,
			"peerIdentity":   activeIdentity,
			"publicKey":      activeIdentity,
			"sessionId":      sessID,
			"assignedIp":     assignedIP,
			"serverEndpoint": endpoint,
			"allowedIps":     connectData.AllowedIPs,
			"connectedSince": connectedSince,
		})
	}))

	mux.HandleFunc("POST /disconnect", requirePairing(func(w http.ResponseWriter, r *http.Request) {
		message, err := disconnect(r.Context())
		if err != nil {
			code := "TUNNEL_DEACTIVATE_FAILED"
			st.mu.RLock()
			isWireGuard := st.providerType == ProviderWireGuard
			st.mu.RUnlock()
			if isWireGuard {
				code = "WIREGUARD_DEACTIVATE_FAILED"
			}
			writeError(w, http.StatusInternalServerError, code, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"success": true,
			"message": message,
			"state":   "disconnected",
		})
	}))

	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/pair" {
			pair.ServeHTTP(w, r)
			return
		}
		origin := r.Header.Get("Origin")
		if origin != "" {
			rc.mu.RLock()
			allowed := append([]string(nil), rc.allowedOrigins...)
			rc.mu.RUnlock()
			if !isOriginAllowed(origin, allowed) {
				writeError(w, http.StatusForbidden, "FORBIDDEN_ORIGIN", "Origin is not in the agent allowlist")
				return
			}
			setAllowedCorsAndPnaHeaders(w, r, origin)
		}

		if r.Method == http.MethodOptions {
			if origin == "" {
				writeError(w, http.StatusForbidden, "FORBIDDEN_ORIGIN", "Origin header is required for preflight")
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}

		mux.ServeHTTP(w, r)
	})
	return &Agent{handler: handler, state: st, rc: rc, disconnectFn: disconnect}
}

// NewHandler preserves the original public constructor for existing callers.
func NewHandler(cfg AgentConfig) http.Handler { return NewAgent(cfg) }

func getenvFirst(keys ...string) string {
	for _, key := range keys {
		if val := strings.TrimSpace(os.Getenv(key)); val != "" {
			return val
		}
	}
	return ""
}

func generatePairingToken() string {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		log.Fatalf("failed to generate pairing token: %v", err)
	}
	return base64.RawURLEncoding.EncodeToString(buf)
}

func main() {
	if err := runCLI(os.Args[1:]); err != nil {
		log.Fatal(err)
	}
}
