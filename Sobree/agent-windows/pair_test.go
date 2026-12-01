package main

import (
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
)

func TestPairFirstApprovalPersistsAndHotReloads(t *testing.T) {
	path := t.TempDir() + "/config.json"
	h := NewHandler(AgentConfig{ConfigPath: path, Version: "test", Platform: "linux-x64"})
	get := httptest.NewRequest(http.MethodGet, "/pair?origin=http://localhost:3000&api=https://api.example&nonce=nonce_123", nil)
	page := httptest.NewRecorder()
	h.ServeHTTP(page, get)
	if page.Code != http.StatusOK {
		t.Fatalf("GET /pair: %d", page.Code)
	}
	csrf := regexp.MustCompile(`name="csrf_token" value="([^"]+)"`).FindStringSubmatch(page.Body.String())
	if len(csrf) != 2 {
		t.Fatalf("csrf token missing: %s", page.Body.String())
	}
	post := httptest.NewRequest(http.MethodPost, "/pair", strings.NewReader("csrf_token="+csrf[1]))
	post.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	approved := httptest.NewRecorder()
	h.ServeHTTP(approved, post)
	if approved.Code != http.StatusOK || !strings.Contains(approved.Body.String(), "mango-agent-paired") {
		t.Fatalf("POST /pair: %d %s", approved.Code, approved.Body.String())
	}
	cfg, exists, err := LoadPersistedConfig(path)
	if err != nil || !exists {
		t.Fatalf("persisted config: exists=%v err=%v", exists, err)
	}
	if len(cfg.AllowedOrigins) != 1 || cfg.APIURL != "https://api.example" || cfg.PairingToken == "" {
		t.Fatalf("unexpected config: %#v", cfg)
	}
	health := httptest.NewRequest(http.MethodGet, "/health", nil)
	health.Header.Set("Origin", "http://localhost:3000")
	result := httptest.NewRecorder()
	h.ServeHTTP(result, health)
	if result.Code != http.StatusOK {
		t.Fatalf("hot-reloaded health: %d", result.Code)
	}
}

func extractCSRF(t *testing.T, body string) string {
	t.Helper()
	m := regexp.MustCompile(`name="csrf_token" value="([^"]+)"`).FindStringSubmatch(body)
	if len(m) != 2 {
		t.Fatalf("csrf token missing: %s", body)
	}
	return m[1]
}

func TestPairSecurityHeadersValidationCSRFWarningAndLock(t *testing.T) {
	path := t.TempDir() + "/config.json"
	h := NewHandler(AgentConfig{
		ConfigPath:     path,
		AllowedOrigins: []string{"https://portal.example"},
		ApiBaseURL:     "https://api.example",
		PairingToken:   "existing-token",
		Version:        "test",
		Platform:       "linux-x64",
	})

	// 1. Invalid origins and nonces are rejected
	for _, query := range []string{
		"origin=http://evil.example&nonce=nonce_1234",
		"origin=javascript:alert(1)&nonce=nonce_1234",
		"origin=https://portal.example/path&nonce=nonce_1234",
		"origin=https://portal.example?q=1&nonce=nonce_1234",
		"origin=https://portal.example&nonce=short",
		"origin=https://portal.example&nonce=bad!chars",
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/pair?"+query, nil))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for %q, got %d", query, rec.Code)
		}
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
			t.Fatalf("expected no ACAO header on /pair, got %q", got)
		}
		if got := rec.Header().Get("X-Frame-Options"); got != "DENY" {
			t.Fatalf("expected X-Frame-Options DENY, got %q", got)
		}
		if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "frame-ancestors 'none'") {
			t.Fatalf("expected frame-ancestors 'none' in CSP, got %q", csp)
		}
		if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
			t.Fatalf("expected Cache-Control no-store, got %q", cc)
		}
	}

	// 2. Re-pairing already-approved origin with matching API requires no warning checkbox; CSRF is single-use
	getSame := httptest.NewRecorder()
	h.ServeHTTP(getSame, httptest.NewRequest(http.MethodGet, "/pair?origin=https://portal.example&api=https://api.example&nonce=nonce_same_1", nil))
	if getSame.Code != http.StatusOK {
		t.Fatalf("expected 200 re-pairing approved origin, got %d", getSame.Code)
	}
	csrf := extractCSRF(t, getSame.Body.String())

	postMissingCSRF := httptest.NewRecorder()
	reqMissing := httptest.NewRequest(http.MethodPost, "/pair", strings.NewReader("csrf_token=wrong"))
	reqMissing.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	h.ServeHTTP(postMissingCSRF, reqMissing)
	if postMissingCSRF.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for wrong csrf, got %d", postMissingCSRF.Code)
	}

	postValid := httptest.NewRecorder()
	reqValid := httptest.NewRequest(http.MethodPost, "/pair", strings.NewReader("csrf_token="+csrf))
	reqValid.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	h.ServeHTTP(postValid, reqValid)
	if postValid.Code != http.StatusOK || !strings.Contains(postValid.Body.String(), `"pairingToken":"existing-token"`) {
		t.Fatalf("expected 200 preserving existing token, got %d %s", postValid.Code, postValid.Body.String())
	}

	// Reusing the same CSRF token must fail
	postReuse := httptest.NewRecorder()
	reqReuse := httptest.NewRequest(http.MethodPost, "/pair", strings.NewReader("csrf_token="+csrf))
	reqReuse.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	h.ServeHTTP(postReuse, reqReuse)
	if postReuse.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on CSRF replay, got %d", postReuse.Code)
	}

	// 3. Adding a new origin when already configured requires confirm_new_origin=1
	getNew := httptest.NewRecorder()
	h.ServeHTTP(getNew, httptest.NewRequest(http.MethodGet, "/pair?origin=https://portal2.example&api=https://api.example&nonce=nonce_new_2", nil))
	if getNew.Code != http.StatusOK || !strings.Contains(getNew.Body.String(), "confirm_new_origin") {
		t.Fatalf("expected warning checkbox for new origin, got %d %s", getNew.Code, getNew.Body.String())
	}
	csrfNew1 := extractCSRF(t, getNew.Body.String())

	postNoConfirm := httptest.NewRecorder()
	reqNoConfirm := httptest.NewRequest(http.MethodPost, "/pair", strings.NewReader("csrf_token="+csrfNew1))
	reqNoConfirm.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	h.ServeHTTP(postNoConfirm, reqNoConfirm)
	if postNoConfirm.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 without confirm_new_origin, got %d", postNoConfirm.Code)
	}

	getNew2 := httptest.NewRecorder()
	h.ServeHTTP(getNew2, httptest.NewRequest(http.MethodGet, "/pair?origin=https://portal2.example&api=https://api.example&nonce=nonce_new_2", nil))
	csrfNew2 := extractCSRF(t, getNew2.Body.String())
	postConfirm := httptest.NewRecorder()
	reqConfirm := httptest.NewRequest(http.MethodPost, "/pair", strings.NewReader("csrf_token="+csrfNew2+"&confirm_new_origin=1"))
	reqConfirm.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	h.ServeHTTP(postConfirm, reqConfirm)
	if postConfirm.Code != http.StatusOK {
		t.Fatalf("expected 200 with confirm_new_origin=1, got %d %s", postConfirm.Code, postConfirm.Body.String())
	}

	// 4. ConfigLocked rejects unapproved origins with 403 while still allowing re-pairing approved origin
	locked := NewHandler(AgentConfig{
		AllowedOrigins: []string{"https://portal.example"},
		ApiBaseURL:     "https://api.example",
		PairingToken:   "locked-tok",
		ConfigLocked:   true,
	})
	recBlocked := httptest.NewRecorder()
	locked.ServeHTTP(recBlocked, httptest.NewRequest(http.MethodGet, "/pair?origin=https://other.example&api=https://api.example&nonce=nonce_lock_1", nil))
	if recBlocked.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for locked unapproved origin, got %d", recBlocked.Code)
	}
	recAllowed := httptest.NewRecorder()
	locked.ServeHTTP(recAllowed, httptest.NewRequest(http.MethodGet, "/pair?origin=https://portal.example&api=https://api.example&nonce=nonce_lock_2", nil))
	if recAllowed.Code != http.StatusOK {
		t.Fatalf("expected 200 re-pairing approved origin even when locked, got %d", recAllowed.Code)
	}
}
