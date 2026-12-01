//go:build windows

package main

import (
	"bufio"
	"context"
	"io"
	"os"
	"strings"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

func startTrayIPC(agent *Agent) (func() error, error) {
	sd, err := windows.SecurityDescriptorFromString("D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GRGW;;;IU)")
	if err != nil {
		return nil, err
	}
	sa := &windows.SecurityAttributes{Length: uint32(unsafe.Sizeof(windows.SecurityAttributes{})), SecurityDescriptor: sd}
	stop := make(chan struct{})
	var once sync.Once
	var current windows.Handle
	var mu sync.Mutex
	go func() {
		for {
			select {
			case <-stop:
				return
			default:
			}
			h, e := windows.CreateNamedPipe(windows.StringToUTF16Ptr(trayPipeName), windows.PIPE_ACCESS_DUPLEX,
				windows.PIPE_TYPE_MESSAGE|windows.PIPE_READMODE_MESSAGE|windows.PIPE_WAIT, 1, 4096, 4096, 0, sa)
			if e != nil {
				return
			}
			mu.Lock()
			current = h
			mu.Unlock()
			e = windows.ConnectNamedPipe(h, nil)
			if e == windows.ERROR_PIPE_CONNECTED {
				e = nil
			}
			if e == nil {
				f := os.NewFile(uintptr(h), "mango-agent-tray")
				go serveTrayPipe(f, agent)
			} else {
				_ = windows.CloseHandle(h)
			}
			mu.Lock()
			current = 0
			mu.Unlock()
		}
	}()
	return func() error {
		once.Do(func() {
			close(stop)
			mu.Lock()
			if current != 0 {
				_ = windows.CloseHandle(current)
			}
			mu.Unlock()
		})
		return nil
	}, nil
}

func serveTrayPipe(f *os.File, agent *Agent) {
	defer f.Close()
	reader := bufio.NewReader(io.LimitReader(f, 4096))
	line, err := reader.ReadString('\n')
	if err != nil && len(line) == 0 {
		return
	}
	line = strings.TrimSpace(line)
	if len(line) > 4096 {
		return
	}
	_, _ = f.Write(append(handleTrayCommand(context.Background(), agent, []byte(line)), '\n'))
}
