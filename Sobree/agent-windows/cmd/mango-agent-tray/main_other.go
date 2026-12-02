//go:build !windows

package main

import "fmt"

func main() { fmt.Println("mango-agent-tray is only available on Windows") }
