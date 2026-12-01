//go:build windows

package main

import "os/exec"

func restrictWindowsACL(path string) error {
	return exec.Command("icacls", path, "/inheritance:r", "/grant:r", "Administrators:F", "SYSTEM:F").Run()
}
