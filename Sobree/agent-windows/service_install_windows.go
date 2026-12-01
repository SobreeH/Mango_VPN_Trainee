//go:build windows

package main

import (
	"errors"
	"fmt"
	"os"

	"golang.org/x/sys/windows/svc/mgr"
)

func installCommand(args []string) error {
	path, err := prepareInstallConfig(args)
	if err != nil {
		return err
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	m, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer m.Disconnect()
	s, err := m.OpenService(windowsServiceName)
	if err != nil {
		s, err = m.CreateService(windowsServiceName, exe, mgr.Config{DisplayName: "MANGO VPN Zero-Trust Endpoint Agent", Description: "MANGO VPN Zero-Trust Endpoint Agent", StartType: mgr.StartAutomatic}, "run", "--config", path)
		if err != nil {
			return err
		}
	} else {
		defer s.Close()
		if err := s.UpdateConfig(mgr.Config{DisplayName: "MANGO VPN Zero-Trust Endpoint Agent", Description: "MANGO VPN Zero-Trust Endpoint Agent", StartType: mgr.StartAutomatic, BinaryPathName: fmt.Sprintf(`"%s" run --config "%s"`, exe, path)}); err != nil {
			return err
		}
	}
	return s.Start()
}
func uninstallCommand(args []string) error {
	m, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer m.Disconnect()
	s, err := m.OpenService(windowsServiceName)
	if err != nil {
		return errors.New("MangoVpnAgent service is not installed")
	}
	defer s.Close()
	if err := s.Delete(); err != nil {
		return err
	}
	for _, arg := range args {
		if arg == "--purge" {
			return os.Remove(configPathArg(args))
		}
	}
	return nil
}
