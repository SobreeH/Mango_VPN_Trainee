package main

import (
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestPersistedConfigRoundTripAndPermissions(t *testing.T) {
	path := filepath.Join(t.TempDir(), "nested", "config.json")
	want := PersistedConfig{ListenAddr: "127.0.0.1:1", APIURL: "https://vpn.example", AllowedOrigins: []string{"https://portal.example"}, PairingToken: "token", Locked: true}
	if err := SavePersistedConfig(path, want); err != nil {
		t.Fatal(err)
	}
	got, exists, err := LoadPersistedConfig(path)
	if err != nil || !exists {
		t.Fatalf("load: exists=%v err=%v", exists, err)
	}
	if got.APIURL != want.APIURL || got.PairingToken != want.PairingToken || !got.Locked {
		t.Fatalf("round trip mismatch: %#v", got)
	}
	if mode := mustFileMode(t, path); mode&0077 != 0 {
		t.Fatalf("config permissions %o are not private", mode)
	}
}

func mustFileMode(t *testing.T, path string) os.FileMode {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return info.Mode().Perm()
}

func TestBuildHTTPClientWithCustomCA(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) }))
	defer srv.Close()
	caPath := filepath.Join(t.TempDir(), "ca.pem")
	if err := os.WriteFile(caPath, pemEncode(srv.Certificate().Raw), 0600); err != nil {
		t.Fatal(err)
	}
	client, err := BuildHTTPClient(caPath)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := client.Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
}

func pemEncode(der []byte) []byte {
	return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
}

func TestApplyConfigEnvAndCLICommands(t *testing.T) {
	t.Setenv("API_URL", "https://api-override.example")
	t.Setenv("AGENT_ALLOWED_ORIGINS", "https://p1.example,https://p2.example")
	t.Setenv("AGENT_LOCK_CONFIG", "true")

	overridden := applyConfigEnv(PersistedConfig{APIURL: "https://old.example", AllowedOrigins: []string{"https://old.example"}})
	if overridden.APIURL != "https://api-override.example" || len(overridden.AllowedOrigins) != 2 || !overridden.Locked {
		t.Fatalf("unexpected env override result: %#v", overridden)
	}

	cfgPath := filepath.Join(t.TempDir(), "config.json")
	if err := runCLI([]string{"configure", "--config", cfgPath, "--api", "https://vpn.mango.lab", "--origin", "https://vpn.mango.lab", "--lock=true"}); err != nil {
		t.Fatalf("configure failed: %v", err)
	}
	cfg, exists, err := LoadPersistedConfig(cfgPath)
	if err != nil || !exists {
		t.Fatalf("load configured file: exists=%v err=%v", exists, err)
	}
	if cfg.APIURL != "https://vpn.mango.lab" || !cfg.Locked || cfg.PairingToken == "" {
		t.Fatalf("unexpected configured values: %#v", cfg)
	}
	initialToken := cfg.PairingToken

	if err := runCLI([]string{"show-token", "--config", cfgPath}); err != nil {
		t.Fatalf("show-token failed: %v", err)
	}

	if err := runCLI([]string{"reset", "--config", cfgPath}); err != nil {
		t.Fatalf("reset failed: %v", err)
	}
	resetCfg, _, err := LoadPersistedConfig(cfgPath)
	if err != nil {
		t.Fatalf("load after reset: %v", err)
	}
	if resetCfg.APIURL != "" || len(resetCfg.AllowedOrigins) != 0 || resetCfg.Locked || resetCfg.PairingToken == "" || resetCfg.PairingToken == initialToken {
		t.Fatalf("reset did not clear/rotate cleanly: %#v (initial=%q)", resetCfg, initialToken)
	}
}
