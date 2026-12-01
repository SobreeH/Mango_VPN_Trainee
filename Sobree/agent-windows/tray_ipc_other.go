//go:build !windows

package main

func startTrayIPC(_ *Agent) (func() error, error) { return func() error { return nil }, nil }
