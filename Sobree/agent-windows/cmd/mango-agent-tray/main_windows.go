//go:build windows

package main

import (
	"encoding/json"
	"os"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const pipeName = `\\.\pipe\MangoVpnAgentTray`

type trayStatus struct {
	State        string `json:"state"`
	Version      string `json:"version"`
	AssignedIP   string `json:"assignedIp"`
	Provider     string `json:"providerType"`
	APIURL       string `json:"apiUrl"`
	TunnelActive bool   `json:"tunnelActive"`
}
type trayReply struct {
	OK      bool       `json:"ok"`
	Message string     `json:"message"`
	Error   string     `json:"error"`
	Status  trayStatus `json:"status"`
}

var (
	user32                  = windows.NewLazySystemDLL("user32.dll")
	shell32                 = windows.NewLazySystemDLL("shell32.dll")
	kernel32                = windows.NewLazySystemDLL("kernel32.dll")
	procCreateMutex         = kernel32.NewProc("CreateMutexW")
	procShellExecute        = shell32.NewProc("ShellExecuteW")
	procCreatePopupMenu     = user32.NewProc("CreatePopupMenu")
	procAppendMenu          = user32.NewProc("AppendMenuW")
	procTrackPopupMenu      = user32.NewProc("TrackPopupMenu")
	procDestroyMenu         = user32.NewProc("DestroyMenu")
	procSetForegroundWindow = user32.NewProc("SetForegroundWindow")
	procPostMessage         = user32.NewProc("PostMessageW")
	procCreateIcon          = user32.NewProc("CreateIconFromResourceEx")
	procDestroyIcon         = user32.NewProc("DestroyIcon")
)

const (
	mfString      = 0x0000
	mfSeparator   = 0x0800
	mfGrayed      = 0x0001
	tpRightButton = 0x0002
	swHide        = 0
	swShownormal  = 1
	wmNull        = 0
	idOpen        = 1001
	idDisconnect  = 1002
	idService     = 1003
	idExit        = 1004
	idClose       = 1005
)

func utf16(s string) uintptr {
	p, _ := syscall.UTF16PtrFromString(s)
	return uintptr(unsafe.Pointer(p))
}

func openPipe() (*os.File, error) {
	h, err := windows.CreateFile(windows.StringToUTF16Ptr(pipeName), windows.GENERIC_READ|windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(h), "mango-agent-tray-pipe"), nil
}

func command(cmd string) (trayReply, error) {
	f, err := openPipe()
	if err != nil {
		return trayReply{}, err
	}
	defer f.Close()
	_, err = f.Write([]byte(`{"cmd":"` + cmd + `"}` + "\n"))
	if err != nil {
		return trayReply{}, err
	}
	b := make([]byte, 4096)
	n, err := f.Read(b)
	if err != nil {
		return trayReply{}, err
	}
	var reply trayReply
	err = json.Unmarshal(b[:n], &reply)
	return reply, err
}

func createStateIcon(rgb uint32) windows.Handle {
	// A tiny in-memory 1bpp mask/color DIB is sufficient for a dynamic icon;
	// the tray never reads an external icon file.
	bits := make([]byte, 32*32/8)
	for i := range bits {
		bits[i] = byte(rgb >> uint((i%4)*8))
	}
	h, _, _ := procCreateIcon.Call(0, 1, 0, 32, 32, uintptr(unsafe.Pointer(&bits[0])), uintptr(unsafe.Pointer(&bits[0])))
	return windows.Handle(h)
}

func shellOpen(target, verb string) {
	procShellExecute.Call(0, utf16(verb), utf16(target), 0, 0, swShownormal)
}
func service(action string) {
	procShellExecute.Call(0, utf16("runas"), utf16("sc.exe"), utf16(action+" MangoVpnAgent"), 0, swHide)
}

func showMenu(status trayStatus, reachable bool) {
	menu, _, _ := procCreatePopupMenu.Call()
	info := "MANGO VPN Agent (Service Stopped)"
	state := "Service not running"
	if reachable {
		info = "MANGO VPN Agent v" + status.Version
		if status.State == "connected" {
			state = "Connected: " + status.AssignedIP + " (" + status.Provider + ")"
		} else {
			state = "Disconnected"
		}
	}
	procAppendMenu.Call(menu, mfString|mfGrayed, 0, utf16(info))
	procAppendMenu.Call(menu, mfString|mfGrayed, 0, utf16(state))
	procAppendMenu.Call(menu, mfSeparator, 0, 0)
	if strings.HasPrefix(status.APIURL, "http://") || strings.HasPrefix(status.APIURL, "https://") {
		procAppendMenu.Call(menu, mfString, idOpen, utf16("Open Portal"))
	} else {
		procAppendMenu.Call(menu, mfString|mfGrayed, idOpen, utf16("Open Portal"))
	}
	discFlags := uint32(mfString)
	if status.State != "connected" {
		discFlags |= mfGrayed
	}
	procAppendMenu.Call(menu, uintptr(discFlags), idDisconnect, utf16("Disconnect VPN"))
	procAppendMenu.Call(menu, mfSeparator, 0, 0)
	if reachable {
		procAppendMenu.Call(menu, mfString, idService, utf16("Stop Agent Service"))
	} else {
		procAppendMenu.Call(menu, mfString, idService, utf16("Start Agent Service"))
	}
	procAppendMenu.Call(menu, mfString, idExit, utf16("Stop Service && Exit"))
	procAppendMenu.Call(menu, mfSeparator, 0, 0)
	procAppendMenu.Call(menu, mfString, idClose, utf16("Close Tray Icon"))
	procSetForegroundWindow.Call(0)
	selected, _, _ := procTrackPopupMenu.Call(menu, tpRightButton, 0, 0, 0, 0, 0)
	procPostMessage.Call(0, wmNull, 0, 0)
	procDestroyMenu.Call(menu)
	switch selected {
	case idOpen:
		shellOpen(status.APIURL, "open")
	case idDisconnect:
		_, _ = command("disconnect")
	case idService:
		if reachable {
			service("stop")
		} else {
			service("start")
		}
	case idExit:
		service("stop")
		os.Exit(0)
	case idClose:
		os.Exit(0)
	}
}

func main() {
	h, _, _ := procCreateMutex.Call(0, 0, utf16(`Local\MangoVpnAgentTray`))
	if h == 0 || windows.GetLastError() == windows.ERROR_ALREADY_EXISTS {
		return
	}
	defer windows.CloseHandle(windows.Handle(h))
	icons := []windows.Handle{createStateIcon(0x0080c000), createStateIcon(0x00d09020), createStateIcon(0x00404040)}
	defer func() {
		for _, icon := range icons {
			if icon != 0 {
				procDestroyIcon.Call(uintptr(icon))
			}
		}
	}()
	for {
		reply, err := command("status")
		if err == nil {
			showMenu(reply.Status, true)
		}
		time.Sleep(3 * time.Second)
		if err != nil {
			continue
		}
	}
}
