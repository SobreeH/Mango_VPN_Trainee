//go:build windows

package main

import (
	"errors"
	"fmt"
	"os"
	"time"

	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

func waitForServiceStopped(query func() (svc.Status, error), timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for {
		status, err := query()
		if err != nil {
			return err
		}
		if status.State == svc.Stopped {
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("service did not stop within %s", timeout)
		}
		time.Sleep(250 * time.Millisecond)
	}
}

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
	existing := err == nil
	if err != nil {
		s, err = m.CreateService(windowsServiceName, exe, mgr.Config{DisplayName: "MANGO VPN Zero-Trust Endpoint Agent", Description: "MANGO VPN Zero-Trust Endpoint Agent", StartType: mgr.StartAutomatic}, "run", "--config", path)
		if err != nil {
			return err
		}
		defer s.Close()
	} else {
		defer s.Close()
	}
	status, err := s.Query()
	if err != nil {
		return err
	}
	if status.State != svc.Stopped {
		if _, err := s.Control(svc.Stop); err != nil {
			return err
		}
		if err := waitForServiceStopped(s.Query, 15*time.Second); err != nil {
			return err
		}
	}
	if existing {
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
