//go:build !windows

package main

import (
	"log"
	"net/http"
)

func runAgent(addr string, agent *Agent) error {
	log.Printf("MANGO Windows Agent listening on %s", addr)
	closeTray, err := startTrayIPC(agent)
	if err != nil {
		return err
	}
	defer closeTray()
	return http.ListenAndServe(addr, agent)
}
