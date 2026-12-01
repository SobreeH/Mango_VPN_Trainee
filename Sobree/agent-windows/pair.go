package main

import (
	"crypto/rand"
	"encoding/base64"
	"html/template"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

type runtimeConfig struct {
	mu                sync.RWMutex
	allowedOrigins    []string
	apiBaseURL        string
	pairingToken      string
	configLocked      bool
	hasBeenConfigured bool
	configPath        string
	listenAddr        string
	caCertPath        string
	hostname          string
	deviceFingerprint string
	platform          string
}

type csrfEntry struct {
	token, origin, api, nonce string
	requiresWarning           bool
	expires                   time.Time
}

type pairState struct {
	mu      sync.Mutex
	entries map[string]csrfEntry
}

func newPairState() *pairState { return &pairState{entries: make(map[string]csrfEntry)} }

func validPairURL(raw string) (string, bool) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.User != nil || u.Scheme == "" || u.Host == "" || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return "", false
	}
	if !strings.EqualFold(u.Scheme, "https") && !strings.EqualFold(u.Scheme, "http") {
		return "", false
	}
	host := strings.ToLower(u.Hostname())
	if strings.EqualFold(u.Scheme, "http") && host != "localhost" && host != "127.0.0.1" {
		return "", false
	}
	return strings.ToLower(u.Scheme) + "://" + u.Host, true
}

func validNonce(n string) bool {
	if len(n) < 8 || len(n) > 128 {
		return false
	}
	for _, c := range n {
		if !(c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

func (p *pairState) mint(origin, api, nonce string, warning bool) (string, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	for key, item := range p.entries {
		if now.After(item.expires) {
			delete(p.entries, key)
		}
	}
	if len(p.entries) >= 64 {
		var oldest string
		var at time.Time
		for key, item := range p.entries {
			if oldest == "" || item.expires.Before(at) {
				oldest, at = key, item.expires
			}
		}
		delete(p.entries, oldest)
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", false
	}
	token := base64.RawURLEncoding.EncodeToString(b)
	p.entries[token] = csrfEntry{token: token, origin: origin, api: api, nonce: nonce, requiresWarning: warning, expires: now.Add(5 * time.Minute)}
	return token, true
}

func (p *pairState) take(token string) (csrfEntry, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	item, ok := p.entries[token]
	if ok {
		delete(p.entries, token)
	}
	if !ok || time.Now().After(item.expires) {
		return csrfEntry{}, false
	}
	return item, true
}

var pairPage = template.Must(template.New("pair").Parse(`<!doctype html><html><head><meta charset="utf-8"><title>MANGO VPN Pairing</title><style>body{background:#111827;color:#e5e7eb;font:16px system-ui;max-width:620px;margin:10vh auto;padding:2rem}main{background:#1f2937;border-radius:12px;padding:2rem}code{word-break:break-all;color:#93c5fd}button{padding:.7rem 1.2rem;margin:.4rem;border:0;border-radius:6px;cursor:pointer}button[type=submit]{background:#22c55e}.warning{color:#fbbf24}</style></head><body><main><h1>MANGO VPN Agent</h1>{{if .Complete}}<p>Pairing approved.</p><p id="fallback" hidden>Copy this pairing token into the portal:</p><code id="token">{{.PairingToken}}</code><script>const payload={{.Payload}};if(window.opener){window.opener.postMessage(payload,{{.ApprovedOrigin}});window.close()}else{document.getElementById('fallback').hidden=false}</script>{{else}}<p>Approve this portal connection?</p><p>Origin: <code>{{.Origin}}</code></p><p>API: <code>{{.API}}</code></p>{{if .Warning}}<p class="warning">This adds a new origin or changes the control-plane API.</p><form method="post" action="/pair"><label><input type="checkbox" name="confirm_new_origin" value="1" required> I confirm this new pairing</label>{{else}}<form method="post" action="/pair">{{end}}<input type="hidden" name="csrf_token" value="{{.CSRF}}"><button type="submit">Approve</button><button type="button" onclick="window.close()">Cancel</button></form>{{end}}</main></body></html>`))

func pairSecurityHeaders(w http.ResponseWriter) {
	h := w.Header()
	h.Set("X-Frame-Options", "DENY")
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'")
	h.Set("Referrer-Policy", "no-referrer")
	h.Set("Cache-Control", "no-store")
}

func pairHandlers(rc *runtimeConfig) http.Handler {
	ps := newPairState()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		pairSecurityHeaders(w)
		if r.Method == http.MethodGet {
			origin, ok := validPairURL(r.URL.Query().Get("origin"))
			if !ok {
				http.Error(w, "Invalid origin", http.StatusBadRequest)
				return
			}
			apiRaw := r.URL.Query().Get("api")
			if apiRaw == "" {
				apiRaw = origin
			}
			api, ok := validPairURL(apiRaw)
			if !ok {
				http.Error(w, "Invalid API URL", http.StatusBadRequest)
				return
			}
			nonce := r.URL.Query().Get("nonce")
			if !validNonce(nonce) {
				http.Error(w, "Invalid nonce", http.StatusBadRequest)
				return
			}
			rc.mu.RLock()
			allowed := append([]string(nil), rc.allowedOrigins...)
			currentAPI, locked, configured := rc.apiBaseURL, rc.configLocked, rc.hasBeenConfigured
			rc.mu.RUnlock()
			already := isOriginAllowed(origin, allowed)
			changed := currentAPI != "" && !strings.EqualFold(strings.TrimRight(currentAPI, "/"), api)
			if locked && (!already || changed) {
				http.Error(w, "Configuration is locked by IT policy", http.StatusForbidden)
				return
			}
			warning := len(allowed) > 0 && configured && (!already || changed)
			csrf, ok := ps.mint(origin, api, nonce, warning)
			if !ok {
				http.Error(w, "Unable to create pairing challenge", 500)
				return
			}
			_ = pairPage.Execute(w, map[string]any{"Origin": origin, "API": api, "Nonce": nonce, "CSRF": csrf, "Warning": warning})
			return
		}
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		if err := r.ParseForm(); err != nil {
			http.Error(w, "Invalid form", 400)
			return
		}
		entry, ok := ps.take(r.FormValue("csrf_token"))
		if !ok {
			http.Error(w, "Invalid or expired pairing request", 400)
			return
		}
		if entry.requiresWarning && r.FormValue("confirm_new_origin") != "1" {
			http.Error(w, "Confirmation required", 400)
			return
		}
		rc.mu.Lock()
		if rc.configLocked && (!isOriginAllowed(entry.origin, rc.allowedOrigins) || rc.apiBaseURL != "" && !strings.EqualFold(strings.TrimRight(rc.apiBaseURL, "/"), entry.api)) {
			rc.mu.Unlock()
			http.Error(w, "Configuration is locked by IT policy", 403)
			return
		}
		if rc.pairingToken == "" {
			rc.pairingToken = generatePairingToken()
		}
		if !isOriginAllowed(entry.origin, rc.allowedOrigins) {
			rc.allowedOrigins = append(rc.allowedOrigins, entry.origin)
		}
		rc.apiBaseURL, rc.hasBeenConfigured = entry.api, true
		cfg := PersistedConfig{ListenAddr: rc.listenAddr, APIURL: rc.apiBaseURL, AllowedOrigins: append([]string(nil), rc.allowedOrigins...), PairingToken: rc.pairingToken, CACertPath: rc.caCertPath, Hostname: rc.hostname, DeviceFingerprint: rc.deviceFingerprint, Platform: rc.platform, Locked: rc.configLocked}
		token, platform := rc.pairingToken, rc.platform
		path := rc.configPath
		rc.mu.Unlock()
		if path != "" {
			if err := SavePersistedConfig(path, cfg); err != nil {
				http.Error(w, "Unable to persist pairing", 500)
				return
			}
		}
		payload := template.JS(`{"type":"mango-agent-paired","pairingToken":"` + template.JSEscapeString(token) + `","nonce":"` + template.JSEscapeString(entry.nonce) + `","version":"` + template.JSEscapeString(defaultVersion) + `","platform":"` + template.JSEscapeString(platform) + `"}`)
		_ = pairPage.Execute(w, map[string]any{"Complete": true, "PairingToken": token, "Payload": payload, "ApprovedOrigin": template.JS(`"` + template.JSEscapeString(entry.origin) + `"`)})
	})
}
