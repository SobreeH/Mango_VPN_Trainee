package main

import (
	"context"
	"encoding/json"
)

const trayPipeName = `\\.\pipe\MangoVpnAgentTray`

type trayRequest struct {
	Cmd string `json:"cmd"`
}

type trayResponse struct {
	OK      bool        `json:"ok"`
	Message string      `json:"message,omitempty"`
	Error   string      `json:"error,omitempty"`
	Status  *TrayStatus `json:"status,omitempty"`
}

func handleTrayCommand(ctx context.Context, agent *Agent, rawLine []byte) []byte {
	var req trayRequest
	if err := json.Unmarshal(rawLine, &req); err != nil {
		b, _ := json.Marshal(trayResponse{Error: "invalid JSON"})
		return b
	}
	switch req.Cmd {
	case "status":
		status := agent.TraySnapshot()
		b, _ := json.Marshal(trayResponse{OK: true, Status: &status})
		return b
	case "disconnect":
		message, err := agent.Disconnect(ctx)
		if err != nil {
			b, _ := json.Marshal(trayResponse{Error: err.Error()})
			return b
		}
		status := agent.TraySnapshot()
		b, _ := json.Marshal(trayResponse{OK: true, Message: message, Status: &status})
		return b
	default:
		b, _ := json.Marshal(trayResponse{Error: "unsupported command"})
		return b
	}
}
