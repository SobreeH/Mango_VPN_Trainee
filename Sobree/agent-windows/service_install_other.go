//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

func installCommand(args []string) error {
	path, err := prepareInstallConfig(args)
	if err != nil {
		return err
	}
	unit := fmt.Sprintf("[Unit]\nDescription=MANGO VPN Zero-Trust Endpoint Agent\nAfter=network.target\n[Service]\nExecStart=%s run --config %s\nRestart=on-failure\n[Install]\nWantedBy=multi-user.target\n", filepath.Join(filepath.Dir(os.Args[0]), filepath.Base(os.Args[0])), path)
	if err := os.WriteFile("/etc/systemd/system/mango-vpn-agent.service", []byte(unit), 0644); err != nil {
		return err
	}
	if out, err := exec.Command("systemctl", "daemon-reload").CombinedOutput(); err != nil {
		return fmt.Errorf("systemctl daemon-reload: %v (%s)", err, out)
	}
	return exec.Command("systemctl", "enable", "--now", "mango-vpn-agent.service").Run()
}
func uninstallCommand(args []string) error {
	if err := exec.Command("systemctl", "disable", "--now", "mango-vpn-agent.service").Run(); err != nil {
		return err
	}
	if err := os.Remove("/etc/systemd/system/mango-vpn-agent.service"); err != nil && !os.IsNotExist(err) {
		return err
	}
	for _, arg := range args {
		if arg == "--purge" {
			return os.Remove(configPathArg(args))
		}
	}
	return nil
}
