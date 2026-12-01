package main

import (
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

type PersistedConfig struct {
	ListenAddr        string   `json:"listenAddr"`
	APIURL            string   `json:"apiUrl"`
	AllowedOrigins    []string `json:"allowedOrigins"`
	PairingToken      string   `json:"pairingToken"`
	CACertPath        string   `json:"caCertPath"`
	Hostname          string   `json:"hostname"`
	DeviceFingerprint string   `json:"deviceFingerprint"`
	Platform          string   `json:"platform"`
	Locked            bool     `json:"locked"`
}

func DefaultConfigPath() string {
	if path := strings.TrimSpace(os.Getenv("AGENT_CONFIG_PATH")); path != "" {
		return path
	}
	if runtime.GOOS == "windows" {
		return `C:\ProgramData\MangoVPN\config.json`
	}
	return "/etc/mango-vpn/config.json"
}

func LoadPersistedConfig(path string) (PersistedConfig, bool, error) {
	var cfg PersistedConfig
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return cfg, false, nil
	}
	if err != nil {
		return cfg, false, err
	}
	if err := json.Unmarshal(b, &cfg); err != nil {
		return cfg, true, fmt.Errorf("decode persisted config: %w", err)
	}
	return cfg, true, nil
}

func SavePersistedConfig(path string, cfg PersistedConfig) error {
	if strings.TrimSpace(path) == "" {
		return errors.New("config path is required")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	b = append(b, '\n')
	f, err := os.CreateTemp(filepath.Dir(path), ".mango-vpn-config-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if runtime.GOOS != "windows" {
		if err := f.Chmod(0o600); err != nil {
			_ = f.Close()
			return err
		}
	}
	if _, err := f.Write(b); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	if runtime.GOOS == "windows" {
		if err := restrictWindowsFile(path); err != nil {
			return err
		}
	}
	return nil
}

func defaultDeviceFingerprint(hostname, platform string) string {
	hostname = strings.TrimSpace(hostname)
	if hostname == "" {
		hostname, _ = os.Hostname()
	}
	if hostname == "" {
		hostname = "MANGO-CLIENT"
	}
	sum := sha256.Sum256([]byte(hostname))
	prefix := "win-"
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(platform)), "linux") {
		prefix = "lnx-"
	}
	return prefix + hex.EncodeToString(sum[:])[:24]
}

func BuildHTTPClient(caCertPath string) (*http.Client, error) {
	var pool *x509.CertPool
	if path := strings.TrimSpace(caCertPath); path != "" {
		var err error
		pool, err = x509.SystemCertPool()
		if err != nil || pool == nil {
			pool = x509.NewCertPool()
		}
		pem, err := os.ReadFile(path)
		if err != nil {
			return nil, fmt.Errorf("read custom CA certificate: %w", err)
		}
		if ok := pool.AppendCertsFromPEM(pem); !ok {
			return nil, errors.New("custom CA certificate contains no valid certificates")
		}
	}
	return &http.Client{Timeout: 15 * time.Second, Transport: &http.Transport{
		TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12},
	}}, nil
}

func applyConfigEnv(cfg PersistedConfig) PersistedConfig {
	set := func(keys ...string) (string, bool) {
		for _, key := range keys {
			if v, ok := os.LookupEnv(key); ok {
				return strings.TrimSpace(v), true
			}
		}
		return "", false
	}
	if v, ok := set("AGENT_LISTEN_ADDR", "MANGO_AGENT_ADDR"); ok {
		cfg.ListenAddr = v
	}
	if v, ok := set("API_URL", "MANGO_API_URL"); ok {
		cfg.APIURL = v
	}
	if v, ok := set("AGENT_ALLOWED_ORIGINS", "MANGO_AGENT_ALLOWED_ORIGINS"); ok {
		if v == "" {
			cfg.AllowedOrigins = []string{}
		} else {
			cfg.AllowedOrigins = strings.Split(v, ",")
		}
	}
	if v, ok := set("AGENT_PAIRING_TOKEN", "MANGO_AGENT_PAIRING_TOKEN"); ok {
		cfg.PairingToken = v
	}
	if v, ok := set("AGENT_CA_CERT", "MANGO_AGENT_CA_CERT"); ok {
		cfg.CACertPath = v
	}
	if v, ok := set("AGENT_HOSTNAME"); ok {
		cfg.Hostname = v
	}
	if v, ok := set("AGENT_DEVICE_FINGERPRINT"); ok {
		cfg.DeviceFingerprint = v
	}
	if v, ok := set("AGENT_PLATFORM", "MANGO_AGENT_PLATFORM"); ok {
		cfg.Platform = v
	}
	if v, ok := set("AGENT_LOCK_CONFIG"); ok {
		cfg.Locked = strings.EqualFold(v, "true") || v == "1"
	}
	return cfg
}

func restrictWindowsFile(path string) error { return restrictWindowsACL(path) }
