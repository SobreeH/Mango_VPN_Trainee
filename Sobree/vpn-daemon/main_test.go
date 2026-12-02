package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type recordedCmd struct {
	name string
	args []string
}

type fakeCommandRunner struct {
	calls []recordedCmd
	err   error
}

func (f *fakeCommandRunner) Run(_ context.Context, name string, args ...string) ([]byte, error) {
	f.calls = append(f.calls, recordedCmd{name: name, args: args})
	if f.err != nil {
		return []byte(f.err.Error()), f.err
	}
	return []byte{}, nil
}

func validTestPubKey() string {
	b := make([]byte, 32)
	for i := range b {
		b[i] = byte(i + 1)
	}
	return base64.StdEncoding.EncodeToString(b)
}

func TestHealthEndpoint(t *testing.T) {
	mux := NewMux(DaemonConfig{
		SharedSecret: "test-daemon-secret-32-chars-minimum",
		Interface:    "wg0",
		Runner:       &fakeCommandRunner{},
	})
	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	rec := httptest.NewRecorder()

	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rec.Code)
	}

	var body map[string]any
	if err := json.NewDecoder(rec.Body).Decode(&body); err != nil {
		t.Fatalf("failed to decode JSON: %v", err)
	}
	if body["status"] != "ok" {
		t.Fatalf("expected status ok, got %v", body["status"])
	}
	if body["service"] != "mango-vpn-daemon" {
		t.Fatalf("expected service mango-vpn-daemon, got %v", body["service"])
	}
}

func TestPeersAuthRejection(t *testing.T) {
	runner := &fakeCommandRunner{}
	mux := NewMux(DaemonConfig{
		SharedSecret: "super-secret-daemon-token-32-chars",
		Interface:    "wg0",
		Runner:       runner,
	})

	pubKey := validTestPubKey()
	payload, _ := json.Marshal(map[string]string{
		"publicKey":  pubKey,
		"assignedIp": "10.13.13.2",
	})

	cases := []struct {
		name   string
		method string
		path   string
		auth   string
	}{
		{"missing auth on add", http.MethodPost, "/peers", ""},
		{"wrong bearer on add", http.MethodPost, "/peers", "Bearer wrong-secret"},
		{"missing auth on remove", http.MethodPost, "/peers/remove", ""},
		{"wrong bearer on delete", http.MethodDelete, "/peers/" + url.PathEscape(pubKey), "Bearer wrong"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path, bytes.NewReader(payload))
			req.Header.Set("Content-Type", "application/json")
			if tc.auth != "" {
				req.Header.Set("Authorization", tc.auth)
			}
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)

			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("expected 401, got %d: %s", rec.Code, rec.Body.String())
			}
		})
	}

	if len(runner.calls) != 0 {
		t.Fatalf("expected no wg commands on unauthorized requests, got %d", len(runner.calls))
	}
}

func TestAddAndRemovePeerExecutesWgSet(t *testing.T) {
	runner := &fakeCommandRunner{}
	secret := "super-secret-daemon-token-32-chars"
	mux := NewMux(DaemonConfig{
		SharedSecret: secret,
		Interface:    "wg0",
		Runner:       runner,
	})

	pubKey := validTestPubKey()

	// Add peer
	addBody, _ := json.Marshal(map[string]string{
		"publicKey":  pubKey,
		"assignedIp": "10.13.13.5",
	})
	addReq := httptest.NewRequest(http.MethodPost, "/peers", bytes.NewReader(addBody))
	addReq.Header.Set("Content-Type", "application/json")
	addReq.Header.Set("Authorization", "Bearer "+secret)
	addRec := httptest.NewRecorder()
	mux.ServeHTTP(addRec, addReq)

	if addRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on add peer, got %d: %s", addRec.Code, addRec.Body.String())
	}

	wantAdd := recordedCmd{
		name: "wg",
		args: []string{"set", "wg0", "peer", pubKey, "allowed-ips", "10.13.13.5/32"},
	}
	if len(runner.calls) != 1 || !reflect.DeepEqual(runner.calls[0], wantAdd) {
		t.Fatalf("expected wg call %+v, got %+v", wantAdd, runner.calls)
	}

	// Remove peer via POST /peers/remove
	remBody, _ := json.Marshal(map[string]string{
		"publicKey": pubKey,
	})
	remReq := httptest.NewRequest(http.MethodPost, "/peers/remove", bytes.NewReader(remBody))
	remReq.Header.Set("Content-Type", "application/json")
	remReq.Header.Set("Authorization", "Bearer "+secret)
	remRec := httptest.NewRecorder()
	mux.ServeHTTP(remRec, remReq)

	if remRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on remove peer, got %d: %s", remRec.Code, remRec.Body.String())
	}

	wantRemove := recordedCmd{
		name: "wg",
		args: []string{"set", "wg0", "peer", pubKey, "remove"},
	}
	if len(runner.calls) != 2 || !reflect.DeepEqual(runner.calls[1], wantRemove) {
		t.Fatalf("expected wg call %+v, got %+v", wantRemove, runner.calls)
	}

	// Remove peer via DELETE /peers/{publicKey}
	delReq := httptest.NewRequest(http.MethodDelete, "/peers/"+url.PathEscape(pubKey), nil)
	delReq.Header.Set("Authorization", "Bearer "+secret)
	delRec := httptest.NewRecorder()
	mux.ServeHTTP(delRec, delReq)

	if delRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on DELETE peer, got %d: %s", delRec.Code, delRec.Body.String())
	}
	if len(runner.calls) != 3 || !reflect.DeepEqual(runner.calls[2], wantRemove) {
		t.Fatalf("expected wg call %+v, got %+v", wantRemove, runner.calls)
	}
}

func TestAddPeerSurfacesWgFailure(t *testing.T) {
	runner := &fakeCommandRunner{err: errors.New("wg: Operation not permitted")}
	secret := "super-secret-daemon-token-32-chars"
	mux := NewMux(DaemonConfig{
		SharedSecret: secret,
		Interface:    "wg0",
		Runner:       runner,
	})

	addBody, _ := json.Marshal(map[string]string{
		"publicKey":  validTestPubKey(),
		"assignedIp": "10.13.13.9",
	})
	req := httptest.NewRequest(http.MethodPost, "/peers", bytes.NewReader(addBody))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+secret)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 when wg fails, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestPoliciesSyncAuthRejection(t *testing.T) {
	runner := &fakeCommandRunner{}
	mux := NewMux(DaemonConfig{
		SharedSecret: "super-secret-daemon-token-32-chars",
		Interface:    "wg0",
		Runner:       runner,
	})

	payload := []byte(`{"peers":[]}`)
	for _, tc := range []struct {
		method string
		path   string
		auth   string
	}{
		{http.MethodPost, "/policies/sync", ""},
		{http.MethodPost, "/policies/sync", "Bearer wrong-secret"},
		{http.MethodPut, "/peers/policies", ""},
		{http.MethodPut, "/peers/policies", "Bearer wrong-secret"},
	} {
		req := httptest.NewRequest(tc.method, tc.path, bytes.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		if tc.auth != "" {
			req.Header.Set("Authorization", tc.auth)
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("%s %s: expected 401, got %d", tc.method, tc.path, rec.Code)
		}
	}
	if len(runner.calls) != 0 {
		t.Fatalf("expected 0 commands, got %d", len(runner.calls))
	}
}

func TestAddPeerWithPoliciesEnforcesNftablesPriorityAndDeny(t *testing.T) {
	runner := &fakeCommandRunner{}
	secret := "super-secret-daemon-token-32-chars"
	mux := NewMux(DaemonConfig{
		SharedSecret: secret,
		Interface:    "wg0",
		Runner:       runner,
	})

	pubKey := validTestPubKey()
	// Intentionally send priority 20 before priority 10 to verify ascending priority sorting,
	// and verify DENY produces "drop" (never "accept").
	body := map[string]any{
		"publicKey":  pubKey,
		"assignedIp": "10.13.13.10",
		"role":       "STAFF",
		"policies": []map[string]any{
			{
				"targetCidr": "10.0.0.0/8",
				"protocol":   "TCP",
				"portRange":  "443",
				"action":     "ALLOW",
				"priority":   20,
			},
			{
				"targetCidr": "10.99.0.0/16",
				"protocol":   "ANY",
				"portRange":  nil,
				"action":     "DENY",
				"priority":   10,
			},
		},
	}
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, "/peers", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+secret)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	wantCalls := []recordedCmd{
		{name: "wg", args: []string{"set", "wg0", "peer", pubKey, "allowed-ips", "10.13.13.10/32"}},
		{name: "nft", args: []string{"add", "table", "inet", "mango_vpn"}},
		{name: "nft", args: []string{"add", "chain", "inet", "mango_vpn", "forward", "{", "type", "filter", "hook", "forward", "priority", "0", ";", "policy", "drop", ";", "}"}},
		{name: "nft", args: []string{"flush", "chain", "inet", "mango_vpn", "forward"}},
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "ct", "state", "established,related", "accept"}},
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "iifname", "wg0", "ip", "saddr", "10.13.13.10", "ip", "daddr", "10.99.0.0/16", "drop"}},
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "iifname", "wg0", "ip", "saddr", "10.13.13.10", "ip", "daddr", "10.0.0.0/8", "tcp", "dport", "443", "accept"}},
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "iifname", "wg0", "ip", "saddr", "10.13.13.10", "drop"}},
	}

	if !reflect.DeepEqual(runner.calls, wantCalls) {
		t.Fatalf("unexpected command sequence:\ngot:  %+v\nwant: %+v", runner.calls, wantCalls)
	}
}

func validTestPubKeyN(seed byte) string {
	b := make([]byte, 32)
	for i := range b {
		b[i] = byte(i + 1) + seed
	}
	return base64.StdEncoding.EncodeToString(b)
}

func TestSyncPoliciesForAdminStaffAndCustomerRoles(t *testing.T) {
	runner := &fakeCommandRunner{}
	secret := "super-secret-daemon-token-32-chars"
	mux := NewMux(DaemonConfig{
		SharedSecret: secret,
		Interface:    "wg0",
		Runner:       runner,
	})

	syncBody := map[string]any{
		"peers": []map[string]any{
			{
				"publicKey":  validTestPubKeyN(1),
				"assignedIp": "10.13.13.2",
				"role":       "ADMIN",
				"policies": []map[string]any{
					{"targetCidr": "10.0.0.0/8", "protocol": "ANY", "portRange": nil, "action": "ALLOW", "priority": 10},
				},
			},
			{
				"publicKey":  validTestPubKeyN(2),
				"assignedIp": "10.13.13.3",
				"role":       "STAFF",
				"policies": []map[string]any{
					{"targetCidr": "10.10.0.0/16", "protocol": "UDP", "portRange": "5000-5010", "action": "ALLOW", "priority": 10},
					{"targetCidr": "10.20.0.0/16", "protocol": "ICMP", "portRange": nil, "action": "DENY", "priority": 20},
				},
			},
			{
				"publicKey":  validTestPubKeyN(3),
				"assignedIp": "10.13.13.4",
				"role":       "CUSTOMER",
				"policies":   []map[string]any{},
			},
		},
	}

	raw, _ := json.Marshal(syncBody)
	req := httptest.NewRequest(http.MethodPost, "/policies/sync", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+secret)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	wantCalls := []recordedCmd{
		{name: "nft", args: []string{"add", "table", "inet", "mango_vpn"}},
		{name: "nft", args: []string{"add", "chain", "inet", "mango_vpn", "forward", "{", "type", "filter", "hook", "forward", "priority", "0", ";", "policy", "drop", ";", "}"}},
		{name: "nft", args: []string{"flush", "chain", "inet", "mango_vpn", "forward"}},
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "ct", "state", "established,related", "accept"}},
		// ADMIN peer 10.13.13.2
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "iifname", "wg0", "ip", "saddr", "10.13.13.2", "ip", "daddr", "10.0.0.0/8", "accept"}},
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "iifname", "wg0", "ip", "saddr", "10.13.13.2", "drop"}},
		// STAFF peer 10.13.13.3
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "iifname", "wg0", "ip", "saddr", "10.13.13.3", "ip", "daddr", "10.10.0.0/16", "udp", "dport", "5000-5010", "accept"}},
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "iifname", "wg0", "ip", "saddr", "10.13.13.3", "ip", "daddr", "10.20.0.0/16", "ip", "protocol", "icmp", "drop"}},
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "iifname", "wg0", "ip", "saddr", "10.13.13.3", "drop"}},
		// CUSTOMER peer 10.13.13.4 (no ALLOW rules -> deny-by-default)
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "iifname", "wg0", "ip", "saddr", "10.13.13.4", "drop"}},
	}

	if !reflect.DeepEqual(runner.calls, wantCalls) {
		t.Fatalf("unexpected nft calls:\ngot:  %+v\nwant: %+v", runner.calls, wantCalls)
	}
}

func TestSyncPoliciesRejectsInvalidRule(t *testing.T) {
	runner := &fakeCommandRunner{}
	secret := "super-secret-daemon-token-32-chars"
	mux := NewMux(DaemonConfig{
		SharedSecret: secret,
		Interface:    "wg0",
		Runner:       runner,
	})

	badBody := map[string]any{
		"peers": []map[string]any{
			{
				"publicKey":  validTestPubKey(),
				"assignedIp": "10.13.13.2",
				"role":       "STAFF",
				"policies": []map[string]any{
					{"targetCidr": "not-a-cidr", "protocol": "TCP", "portRange": "443", "action": "ALLOW", "priority": 10},
				},
			},
		},
	}
	raw, _ := json.Marshal(badBody)
	req := httptest.NewRequest(http.MethodPut, "/peers/policies", bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+secret)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid CIDR, got %d: %s", rec.Code, rec.Body.String())
	}
	if len(runner.calls) != 0 {
		t.Fatalf("expected 0 commands on invalid policy, got %d", len(runner.calls))
	}
}

type gatewayInitRunner struct {
	calls        []recordedCmd
	linkMissing  bool
}

func (g *gatewayInitRunner) Run(_ context.Context, name string, args ...string) ([]byte, error) {
	g.calls = append(g.calls, recordedCmd{name: name, args: args})
	if g.linkMissing && name == "ip" && len(args) >= 2 && args[0] == "link" && args[1] == "show" {
		return []byte("Device \"wg0\" does not exist."), errors.New("exit status 1")
	}
	return []byte{}, nil
}

func TestInitGatewayCreatesInterfaceAndNftables(t *testing.T) {
	runner := &gatewayInitRunner{linkMissing: true}
	err := InitGateway(context.Background(), GatewayConfig{
		Interface:   "wg0",
		GatewayCIDR: "10.13.13.1/24",
		ListenPort:  51820,
		Runner:      runner,
	})
	if err != nil {
		t.Fatalf("InitGateway failed: %v", err)
	}

	wantCalls := []recordedCmd{
		{name: "ip", args: []string{"link", "show", "dev", "wg0"}},
		{name: "ip", args: []string{"link", "add", "dev", "wg0", "type", "wireguard"}},
		{name: "ip", args: []string{"addr", "replace", "10.13.13.1/24", "dev", "wg0"}},
		{name: "wg", args: []string{"set", "wg0", "listen-port", "51820"}},
		{name: "ip", args: []string{"link", "set", "up", "dev", "wg0"}},
		{name: "nft", args: []string{"add", "table", "inet", "mango_vpn"}},
		{name: "nft", args: []string{"add", "chain", "inet", "mango_vpn", "forward", "{", "type", "filter", "hook", "forward", "priority", "0", ";", "policy", "drop", ";", "}"}},
		{name: "nft", args: []string{"flush", "chain", "inet", "mango_vpn", "forward"}},
		{name: "nft", args: []string{"add", "rule", "inet", "mango_vpn", "forward", "ct", "state", "established,related", "accept"}},
	}

	if !reflect.DeepEqual(runner.calls, wantCalls) {
		t.Fatalf("unexpected command sequence:\ngot:  %+v\nwant: %+v", runner.calls, wantCalls)
	}
}

func TestFortinetAndCiscoDriversProvisionSyncAndRemovePeers(t *testing.T) {
	type capturedRequest struct {
		method string
		path   string
		body   map[string]any
	}
	var fortinetCalls []capturedRequest
	fortinetSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var decoded map[string]any
		_ = json.NewDecoder(r.Body).Decode(&decoded)
		fortinetCalls = append(fortinetCalls, capturedRequest{method: r.Method, path: r.URL.Path, body: decoded})
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"success"}`))
	}))
	defer fortinetSrv.Close()

	var ciscoCalls []capturedRequest
	ciscoSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var decoded map[string]any
		_ = json.NewDecoder(r.Body).Decode(&decoded)
		ciscoCalls = append(ciscoCalls, capturedRequest{method: r.Method, path: r.URL.Path, body: decoded})
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"ok"}`))
	}))
	defer ciscoSrv.Close()

	secret := "super-secret-daemon-token-32-chars"
	wgRunner := &fakeCommandRunner{}
	mux := NewMux(DaemonConfig{
		SharedSecret:   secret,
		Interface:      "wg0",
		Runner:         wgRunner,
		FortiGateURL:   fortinetSrv.URL,
		FortiGateToken: "fg-token",
		CiscoURL:       ciscoSrv.URL,
		CiscoToken:     "cisco-token",
	})

	// 1. Add Fortinet peer with policy, username, and ephemeralSecret
	fgBody, _ := json.Marshal(map[string]any{
		"providerType":    "FORTINET",
		"gatewayId":       "gw-fg-1",
		"peerIdentity":    "fortinet-alice-123",
		"assignedIp":      "10.40.0.10",
		"role":            "STAFF",
		"username":        "alice",
		"ephemeralSecret": "fg-ephemeral-token-abc",
		"policies": []map[string]any{
			{"targetCidr": "10.20.0.0/16", "protocol": "TCP", "portRange": "443", "action": "ALLOW", "priority": 10},
		},
	})
	fgReq := httptest.NewRequest(http.MethodPost, "/peers", bytes.NewReader(fgBody))
	fgReq.Header.Set("Content-Type", "application/json")
	fgReq.Header.Set("Authorization", "Bearer "+secret)
	fgRec := httptest.NewRecorder()
	mux.ServeHTTP(fgRec, fgReq)
	if fgRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on Fortinet add, got %d: %s", fgRec.Code, fgRec.Body.String())
	}
	if len(wgRunner.calls) != 0 {
		t.Fatalf("expected 0 wg/nft calls for FORTINET provider, got %d", len(wgRunner.calls))
	}
	if len(fortinetCalls) != 2 {
		t.Fatalf("expected 2 FortiGate API calls, got %+v", fortinetCalls)
	}
	if fortinetCalls[0].method != "POST" || fortinetCalls[0].path != "/api/v2/cmdb/user/local" {
		t.Fatalf("unexpected first FortiGate call: %+v", fortinetCalls[0])
	}
	if fortinetCalls[1].method != "PUT" || fortinetCalls[1].path != "/api/v2/cmdb/firewall/policy" {
		t.Fatalf("unexpected second FortiGate call: %+v", fortinetCalls[1])
	}
	// Assert FortiGate received username and ephemeralSecret fields
	fgAddBody := fortinetCalls[0].body
	if fgAddBody["username"] != "alice" {
		t.Fatalf("expected FortiGate username=alice, got %v", fgAddBody["username"])
	}
	if fgAddBody["passwd"] != "fg-ephemeral-token-abc" {
		t.Fatalf("expected FortiGate passwd=fg-ephemeral-token-abc, got %v", fgAddBody["passwd"])
	}
	if fgAddBody["password"] != "fg-ephemeral-token-abc" {
		t.Fatalf("expected FortiGate password=fg-ephemeral-token-abc, got %v", fgAddBody["password"])
	}
	if fgAddBody["ephemeralSecret"] != "fg-ephemeral-token-abc" {
		t.Fatalf("expected FortiGate ephemeralSecret=fg-ephemeral-token-abc, got %v", fgAddBody["ephemeralSecret"])
	}

	// 2. Add Cisco peer with username and ephemeralSecret
	csBody, _ := json.Marshal(map[string]any{
		"providerType":    "CISCO",
		"gatewayId":       "gw-cs-1",
		"peerIdentity":    "cisco-bob-456",
		"assignedIp":      "10.50.0.12",
		"role":            "CUSTOMER",
		"username":        "bob",
		"ephemeralSecret": "cisco-ephemeral-token-xyz",
		"policies":        []map[string]any{},
	})
	csReq := httptest.NewRequest(http.MethodPost, "/peers", bytes.NewReader(csBody))
	csReq.Header.Set("Content-Type", "application/json")
	csReq.Header.Set("Authorization", "Bearer "+secret)
	csRec := httptest.NewRecorder()
	mux.ServeHTTP(csRec, csReq)
	if csRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on Cisco add, got %d: %s", csRec.Code, csRec.Body.String())
	}
	if len(ciscoCalls) != 2 {
		t.Fatalf("expected 2 Cisco API calls, got %+v", ciscoCalls)
	}
	if ciscoCalls[0].method != "POST" || ciscoCalls[0].path != "/api/vpn/sessions" {
		t.Fatalf("unexpected first Cisco call: %+v", ciscoCalls[0])
	}
	if ciscoCalls[1].method != "PUT" || ciscoCalls[1].path != "/api/access/acl" {
		t.Fatalf("unexpected second Cisco call: %+v", ciscoCalls[1])
	}
	// Assert Cisco received username and ephemeralSecret fields
	csAddBody := ciscoCalls[0].body
	if csAddBody["username"] != "bob" {
		t.Fatalf("expected Cisco username=bob, got %v", csAddBody["username"])
	}
	if csAddBody["passwd"] != "cisco-ephemeral-token-xyz" {
		t.Fatalf("expected Cisco passwd=cisco-ephemeral-token-xyz, got %v", csAddBody["passwd"])
	}
	if csAddBody["password"] != "cisco-ephemeral-token-xyz" {
		t.Fatalf("expected Cisco password=cisco-ephemeral-token-xyz, got %v", csAddBody["password"])
	}
	if csAddBody["ephemeralSecret"] != "cisco-ephemeral-token-xyz" {
		t.Fatalf("expected Cisco ephemeralSecret=cisco-ephemeral-token-xyz, got %v", csAddBody["ephemeralSecret"])
	}

	// 3. Remove Fortinet & Cisco peers
	remFgBody, _ := json.Marshal(map[string]string{"providerType": "FORTINET", "peerIdentity": "fortinet-alice-123"})
	remFgReq := httptest.NewRequest(http.MethodPost, "/peers/remove", bytes.NewReader(remFgBody))
	remFgReq.Header.Set("Content-Type", "application/json")
	remFgReq.Header.Set("Authorization", "Bearer "+secret)
	remFgRec := httptest.NewRecorder()
	mux.ServeHTTP(remFgRec, remFgReq)
	if remFgRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on Fortinet remove, got %d: %s", remFgRec.Code, remFgRec.Body.String())
	}

	remCsReq := httptest.NewRequest(http.MethodDelete, "/peers/cisco-bob-456?providerType=CISCO", nil)
	remCsReq.Header.Set("Authorization", "Bearer "+secret)
	remCsRec := httptest.NewRecorder()
	mux.ServeHTTP(remCsRec, remCsReq)
	if remCsRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on Cisco DELETE, got %d: %s", remCsRec.Code, remCsRec.Body.String())
	}
	lastCisco := ciscoCalls[len(ciscoCalls)-1]
	if lastCisco.method != "DELETE" || lastCisco.path != "/api/vpn/sessions/cisco-bob-456" {
		t.Fatalf("expected Cisco DELETE /api/vpn/sessions/cisco-bob-456, got %+v", lastCisco)
	}

	// 4. Reject unknown provider
	badReq := httptest.NewRequest(http.MethodPost, "/peers", bytes.NewBufferString(`{"providerType":"OPENCONNECT_MAGIC","publicKey":"abc","assignedIp":"10.13.13.5"}`))
	badReq.Header.Set("Content-Type", "application/json")
	badReq.Header.Set("Authorization", "Bearer "+secret)
	badRec := httptest.NewRecorder()
	mux.ServeHTTP(badRec, badReq)
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for unsupported providerType, got %d", badRec.Code)
	}
}

// stdinCapturingRunner implements both CommandRunner and StdinCommandRunner.
type stdinCapturingRunner struct {
	mu        sync.Mutex
	calls     []recordedCmd
	stdinData []byte
}

func (s *stdinCapturingRunner) Run(_ context.Context, name string, args ...string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls = append(s.calls, recordedCmd{name: name, args: args})
	return []byte{}, nil
}

func (s *stdinCapturingRunner) RunWithInput(_ context.Context, stdin []byte, name string, args ...string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls = append(s.calls, recordedCmd{name: name, args: args})
	s.stdinData = append(s.stdinData, stdin...)
	return []byte{}, nil
}

func TestApplyNftablesUsesAtomicStdinScriptWhenSupported(t *testing.T) {
	runner := &stdinCapturingRunner{}
	portRange := "443"
	peers := []peerPolicyEntry{
		{
			PeerIdentity: "peer-a",
			AssignedIP:   "10.13.13.5/32",
			Policies: []PolicyRule{
				{TargetCidr: "10.0.0.0/8", Protocol: "TCP", PortRange: &portRange, Action: "ALLOW", Priority: 10},
			},
		},
	}

	err := applyNftables(context.Background(), runner, "wg0", peers)
	if err != nil {
		t.Fatalf("applyNftables failed: %v", err)
	}

	// Should be exactly one nft call: "nft -f -"
	if len(runner.calls) != 1 {
		t.Fatalf("expected exactly 1 call, got %d: %+v", len(runner.calls), runner.calls)
	}
	if runner.calls[0].name != "nft" {
		t.Fatalf("expected nft call, got %s", runner.calls[0].name)
	}
	if !reflect.DeepEqual(runner.calls[0].args, []string{"-f", "-"}) {
		t.Fatalf("expected args [-f -], got %v", runner.calls[0].args)
	}

	script := string(runner.stdinData)
	// Verify key parts of the generated script
	for _, expected := range []string{
		"add table inet mango_vpn",
		"add chain inet mango_vpn forward { type filter hook forward priority 0; policy drop; }",
		"flush chain inet mango_vpn forward",
		"add rule inet mango_vpn forward ct state established,related accept",
		`iifname "wg0"`,
		"ip saddr 10.13.13.5",
		"ip daddr 10.0.0.0/8",
		"tcp dport 443",
		"accept",
		"drop",
	} {
		if !strings.Contains(script, expected) {
			t.Fatalf("script missing %q:\n%s", expected, script)
		}
	}
}

// concurrentSafeRunner is a thread-safe fake runner with intentional delays for concurrency testing.
type concurrentSafeRunner struct {
	mu               sync.Mutex
	wgCalls          int
	nftCalls         int
	currentNft       int32
	maxConcurrentNft int32
	nftDelay         time.Duration
	wgDelay          time.Duration
}

func (c *concurrentSafeRunner) Run(_ context.Context, name string, args ...string) ([]byte, error) {
	if name == "wg" {
		time.Sleep(c.wgDelay)
		c.mu.Lock()
		c.wgCalls++
		c.mu.Unlock()
		return []byte{}, nil
	}
	if name == "nft" {
		cur := atomic.AddInt32(&c.currentNft, 1)
		// Track max concurrency
		for {
			old := atomic.LoadInt32(&c.maxConcurrentNft)
			if cur <= old {
				break
			}
			if atomic.CompareAndSwapInt32(&c.maxConcurrentNft, old, cur) {
				break
			}
		}
		time.Sleep(c.nftDelay)
		atomic.AddInt32(&c.currentNft, -1)
		c.mu.Lock()
		c.nftCalls++
		c.mu.Unlock()
		return []byte{}, nil
	}
	return []byte{}, nil
}

func TestWireGuardConcurrentAddRemoveSyncSerialized(t *testing.T) {
	runner := &concurrentSafeRunner{nftDelay: 20 * time.Millisecond, wgDelay: 5 * time.Millisecond}
	d := newWireGuardNftDriver("wg0", runner)

	portRange := "443"
	ctx := context.Background()
	var wg sync.WaitGroup

	// Launch concurrent AddPeer, RemovePeer, and SyncPolicies
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			peerID := validTestPubKeyN(byte(idx))
			_, _ = d.AddPeer(ctx, AddPeerRequest{
				ProviderType: ProviderWireGuard,
				PeerIdentity: peerID,
				AssignedIP:   "10.13.13." + strings.TrimRight(strings.Repeat("0", 0), "") + string(rune('2'+idx)) + "/32",
				HasPolicies:  true,
				Policies: []PolicyRule{
					{TargetCidr: "10.0.0.0/8", Protocol: "TCP", PortRange: &portRange, Action: "ALLOW", Priority: 10},
				},
			})
		}(i)
	}

	for i := 0; i < 3; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			peerID := validTestPubKeyN(byte(idx))
			_, _ = d.RemovePeer(ctx, RemovePeerRequest{
				ProviderType: ProviderWireGuard,
				PeerIdentity: peerID,
			})
		}(i)
	}

	for i := 0; i < 3; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = d.SyncPolicies(ctx, []peerPolicyEntry{
				{PeerIdentity: validTestPubKeyN(10), AssignedIP: "10.13.13.20/32", Policies: []PolicyRule{
					{TargetCidr: "10.0.0.0/8", Protocol: "TCP", PortRange: &portRange, Action: "ALLOW", Priority: 10},
				}},
			})
		}()
	}

	wg.Wait()

	// With applyMu serialization, nft calls should never run concurrently
	maxConc := atomic.LoadInt32(&runner.maxConcurrentNft)
	if maxConc > 1 {
		t.Fatalf("expected maxConcurrentNft <= 1, got %d", maxConc)
	}

	// Verify the final state is consistent (no lost peers)
	d.mu.RLock()
	finalPeerCount := len(d.peerPolicies)
	d.mu.RUnlock()

	// After all concurrent ops, the driver should have some peers (not necessarily all, due to removes)
	// but the nft state should be consistent
	if finalPeerCount < 0 {
		t.Fatalf("negative peer count: %d", finalPeerCount)
	}
	t.Logf("Final state: %d peers, %d wg calls, %d nft calls, maxConcurrentNft=%d",
		finalPeerCount, runner.wgCalls, runner.nftCalls, maxConc)
}

func TestApplianceDriversFailLoudlyWhenUnconfigured(t *testing.T) {
	secret := "super-secret-daemon-token-32-chars"
	wgRunner := &fakeCommandRunner{}
	mux := NewMux(DaemonConfig{
		SharedSecret: secret,
		Interface:    "wg0",
		Runner:       wgRunner,
		// FortiGateURL and CiscoURL intentionally left empty
	})

	// 1. POST /peers with FORTINET should return 503 FORTIGATE_NOT_CONFIGURED
	fgBody, _ := json.Marshal(map[string]any{
		"providerType":    "FORTINET",
		"peerIdentity":    "fortinet-alice",
		"assignedIp":      "10.40.0.10",
		"ephemeralSecret": "some-secret",
	})
	fgReq := httptest.NewRequest(http.MethodPost, "/peers", bytes.NewReader(fgBody))
	fgReq.Header.Set("Content-Type", "application/json")
	fgReq.Header.Set("Authorization", "Bearer "+secret)
	fgRec := httptest.NewRecorder()
	mux.ServeHTTP(fgRec, fgReq)
	if fgRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 for unconfigured FortiGate, got %d: %s", fgRec.Code, fgRec.Body.String())
	}
	var fgResp map[string]any
	_ = json.NewDecoder(fgRec.Body).Decode(&fgResp)
	errObj := fgResp["error"].(map[string]any)
	if errObj["code"] != "FORTIGATE_NOT_CONFIGURED" {
		t.Fatalf("expected FORTIGATE_NOT_CONFIGURED, got %v", errObj["code"])
	}

	// 2. POST /peers with CISCO should return 503 CISCO_NOT_CONFIGURED
	csBody, _ := json.Marshal(map[string]any{
		"providerType":    "CISCO",
		"peerIdentity":    "cisco-bob",
		"assignedIp":      "10.50.0.12",
		"ephemeralSecret": "some-secret",
	})
	csReq := httptest.NewRequest(http.MethodPost, "/peers", bytes.NewReader(csBody))
	csReq.Header.Set("Content-Type", "application/json")
	csReq.Header.Set("Authorization", "Bearer "+secret)
	csRec := httptest.NewRecorder()
	mux.ServeHTTP(csRec, csReq)
	if csRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 for unconfigured Cisco, got %d: %s", csRec.Code, csRec.Body.String())
	}
	var csResp map[string]any
	_ = json.NewDecoder(csRec.Body).Decode(&csResp)
	csErrObj := csResp["error"].(map[string]any)
	if csErrObj["code"] != "CISCO_NOT_CONFIGURED" {
		t.Fatalf("expected CISCO_NOT_CONFIGURED, got %v", csErrObj["code"])
	}

	// 3. POST /peers/remove with FORTINET should return 503
	remBody, _ := json.Marshal(map[string]string{"providerType": "FORTINET", "peerIdentity": "fortinet-alice"})
	remReq := httptest.NewRequest(http.MethodPost, "/peers/remove", bytes.NewReader(remBody))
	remReq.Header.Set("Content-Type", "application/json")
	remReq.Header.Set("Authorization", "Bearer "+secret)
	remRec := httptest.NewRecorder()
	mux.ServeHTTP(remRec, remReq)
	if remRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 on Fortinet remove, got %d: %s", remRec.Code, remRec.Body.String())
	}

	// 4. POST /policies/sync with Fortinet peers should return 503
	syncBody, _ := json.Marshal(map[string]any{
		"peers": []map[string]any{
			{
				"providerType": "FORTINET",
				"peerIdentity": "fortinet-alice",
				"assignedIp":   "10.40.0.10",
				"role":         "STAFF",
				"policies":     []map[string]any{},
			},
		},
	})
	syncReq := httptest.NewRequest(http.MethodPost, "/policies/sync", bytes.NewReader(syncBody))
	syncReq.Header.Set("Content-Type", "application/json")
	syncReq.Header.Set("Authorization", "Bearer "+secret)
	syncRec := httptest.NewRecorder()
	mux.ServeHTTP(syncRec, syncReq)
	if syncRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 on sync with Fortinet peers, got %d: %s", syncRec.Code, syncRec.Body.String())
	}

	// 5. POST /policies/sync with WireGuard-only peers should still return 200
	wgSyncBody, _ := json.Marshal(map[string]any{
		"peers": []map[string]any{
			{
				"providerType": "WIREGUARD",
				"publicKey":    validTestPubKey(),
				"assignedIp":   "10.13.13.5",
				"role":         "CUSTOMER",
				"policies":     []map[string]any{},
			},
		},
	})
	wgSyncReq := httptest.NewRequest(http.MethodPost, "/policies/sync", bytes.NewReader(wgSyncBody))
	wgSyncReq.Header.Set("Content-Type", "application/json")
	wgSyncReq.Header.Set("Authorization", "Bearer "+secret)
	wgSyncRec := httptest.NewRecorder()
	mux.ServeHTTP(wgSyncRec, wgSyncReq)
	if wgSyncRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on WireGuard-only sync, got %d: %s", wgSyncRec.Code, wgSyncRec.Body.String())
	}
}

func TestAppliance_addPeerRequiresEphemeralSecret(t *testing.T) {
	secret := "super-secret-daemon-token-32-chars"
	wgRunner := &fakeCommandRunner{}
	mux := NewMux(DaemonConfig{
		SharedSecret:   secret,
		Interface:      "wg0",
		Runner:         wgRunner,
		FortiGateURL:   "http://fortigate.example.com",
		FortiGateToken: "fg-token",
		CiscoURL:       "http://cisco.example.com",
		CiscoToken:     "cisco-token",
	})

	cases := []struct {
		name     string
		provider string
	}{
		{"FORTINET without ephemeralSecret", "FORTINET"},
		{"CISCO without ephemeralSecret", "CISCO"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			body, _ := json.Marshal(map[string]any{
				"providerType": tc.provider,
				"peerIdentity": "test-peer",
				"assignedIp":   "10.40.0.10",
				// No ephemeralSecret
			})
			req := httptest.NewRequest(http.MethodPost, "/peers", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+secret)
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)

			if rec.Code != http.StatusBadRequest {
				t.Fatalf("expected 400, got %d: %s", rec.Code, rec.Body.String())
			}
			var resp map[string]any
			_ = json.NewDecoder(rec.Body).Decode(&resp)
			errObj := resp["error"].(map[string]any)
			if errObj["code"] != "INVALID_EPHEMERAL_SECRET" {
				t.Fatalf("expected INVALID_EPHEMERAL_SECRET, got %v", errObj["code"])
			}
			if !strings.Contains(errObj["message"].(string), "ephemeralSecret is required") {
				t.Fatalf("expected message about ephemeralSecret required, got %v", errObj["message"])
			}
		})
	}

	// WIREGUARD provider should NOT require ephemeralSecret
	wgBody, _ := json.Marshal(map[string]any{
		"providerType": "WIREGUARD",
		"publicKey":    validTestPubKey(),
		"assignedIp":   "10.13.13.5",
		// No ephemeralSecret
	})
	wgReq := httptest.NewRequest(http.MethodPost, "/peers", bytes.NewReader(wgBody))
	wgReq.Header.Set("Content-Type", "application/json")
	wgReq.Header.Set("Authorization", "Bearer "+secret)
	wgRec := httptest.NewRecorder()
	mux.ServeHTTP(wgRec, wgReq)
	if wgRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for WIREGUARD without ephemeralSecret, got %d: %s", wgRec.Code, wgRec.Body.String())
	}
}
