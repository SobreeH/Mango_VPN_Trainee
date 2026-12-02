package main

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestHandleTrayCommand(t *testing.T) {
	agent := NewAgent(AgentConfig{Version: "test", ApiBaseURL: "https://api.example", PairingToken: "not-for-tray"})
	for _, tc := range []struct{ name, input, want string }{
		{"status", `{"cmd":"status"}`, `"ok":true`},
		{"invalid", `{`, `"error":"invalid JSON"`},
		{"unknown", `{"cmd":"restart"}`, `"error":"unsupported command"`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := string(handleTrayCommand(context.Background(), agent, []byte(tc.input)))
			if !strings.Contains(got, tc.want) {
				t.Fatalf("got %s, want %s", got, tc.want)
			}
			if strings.Contains(strings.ToLower(got), "pairingtoken") {
				t.Fatal("tray response exposed pairingToken")
			}
		})
	}
	got := string(handleTrayCommand(context.Background(), agent, []byte(`{"cmd":"disconnect"}`)))
	var response trayResponse
	if err := json.Unmarshal([]byte(got), &response); err != nil || !response.OK {
		t.Fatalf("disconnect response: %s", got)
	}
}
