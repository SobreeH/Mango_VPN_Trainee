//go:build !windows

package main

func restrictWindowsACL(_ string) error { return nil }
