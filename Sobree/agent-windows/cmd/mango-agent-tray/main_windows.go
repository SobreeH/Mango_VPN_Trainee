//go:build windows

package main

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	pipeName         = `\\.\pipe\MangoVpnAgentTray`
	wmApp            = 0x8000
	wmTray           = wmApp + 1
	wmTimer          = 0x0113
	wmDestroy        = 0x0002
	wmNull           = 0x0000
	wmLButtonUp      = 0x0202
	wmRButtonUp      = 0x0205
	wmContextMenu    = 0x007B
	nimAdd           = 0x00000000
	nimModify        = 0x00000001
	nimDelete        = 0x00000002
	nifMessage       = 0x00000001
	nifIcon          = 0x00000002
	nifTip           = 0x00000004
	mfString         = 0x0000
	mfSeparator      = 0x0800
	mfGrayed         = 0x0001
	tpmReturnCmd     = 0x0100
	tpmRightButton   = 0x0002
	tpmBottomAlign   = 0x0020
	swHide           = 0
	swShowNormal     = 1
	pollTimerID      = 1
	pollIntervalMs   = 3000
	idOpen           = 1001
	idDisconnect     = 1002
	idService        = 1003
	idExit           = 1004
	idClose          = 1005
)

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

type point struct {
	X int32
	Y int32
}

type msg struct {
	Hwnd    uintptr
	Message uint32
	WParam  uintptr
	LParam  uintptr
	Time    uint32
	Pt      point
}

type wndClassExW struct {
	CbSize        uint32
	Style         uint32
	LpfnWndProc   uintptr
	CbClsExtra    int32
	CbWndExtra    int32
	HInstance     uintptr
	HIcon         uintptr
	HCursor       uintptr
	HbrBackground uintptr
	LpszMenuName  *uint16
	LpszClassName *uint16
	HIconSm       uintptr
}

type notifyIconDataW struct {
	CbSize           uint32
	HWnd             uintptr
	UID              uint32
	UFlags           uint32
	UCallbackMessage uint32
	HIcon            uintptr
	SzTip            [128]uint16
	DwState          uint32
	DwStateMask      uint32
	SzInfo           [256]uint16
	UTimeoutOrVer    uint32
	SzInfoTitle      [64]uint16
	DwInfoFlags      uint32
	GuidItem         [16]byte
	HBalloonIcon     uintptr
}

var (
	user32                  = windows.NewLazySystemDLL("user32.dll")
	shell32                 = windows.NewLazySystemDLL("shell32.dll")
	kernel32                = windows.NewLazySystemDLL("kernel32.dll")
	procGetModuleHandleW    = kernel32.NewProc("GetModuleHandleW")
	procCreateMutexW        = kernel32.NewProc("CreateMutexW")
	procRegisterClassExW    = user32.NewProc("RegisterClassExW")
	procCreateWindowExW     = user32.NewProc("CreateWindowExW")
	procDefWindowProcW      = user32.NewProc("DefWindowProcW")
	procGetMessageW         = user32.NewProc("GetMessageW")
	procTranslateMessage    = user32.NewProc("TranslateMessage")
	procDispatchMessageW    = user32.NewProc("DispatchMessageW")
	procPostQuitMessage     = user32.NewProc("PostQuitMessage")
	procDestroyWindow       = user32.NewProc("DestroyWindow")
	procSetTimer            = user32.NewProc("SetTimer")
	procKillTimer           = user32.NewProc("KillTimer")
	procCreatePopupMenu     = user32.NewProc("CreatePopupMenu")
	procAppendMenuW         = user32.NewProc("AppendMenuW")
	procTrackPopupMenu      = user32.NewProc("TrackPopupMenu")
	procDestroyMenu         = user32.NewProc("DestroyMenu")
	procSetForegroundWindow = user32.NewProc("SetForegroundWindow")
	procPostMessageW        = user32.NewProc("PostMessageW")
	procGetCursorPos        = user32.NewProc("GetCursorPos")
	procCreateIconFromResEx = user32.NewProc("CreateIconFromResourceEx")
	procDestroyIcon         = user32.NewProc("DestroyIcon")
	procShellNotifyIconW    = shell32.NewProc("Shell_NotifyIconW")
	procShellExecuteW       = shell32.NewProc("ShellExecuteW")
)

type trayApp struct {
	hwnd          uintptr
	iconConnected windows.Handle
	iconReady     windows.Handle
	iconStopped   windows.Handle
	currentIcon   windows.Handle
	status        trayStatus
	reachable     bool
}

var appInstance *trayApp

func utf16Ptr(s string) *uint16 {
	p, _ := syscall.UTF16PtrFromString(s)
	return p
}

func openPipe() (*os.File, error) {
	h, err := windows.CreateFile(
		utf16Ptr(pipeName),
		windows.GENERIC_READ|windows.GENERIC_WRITE,
		0,
		nil,
		windows.OPEN_EXISTING,
		0,
		0,
	)
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(h), "mango-agent-tray-pipe"), nil
}

func sendPipeCommand(cmd string) (trayReply, error) {
	f, err := openPipe()
	if err != nil {
		return trayReply{}, err
	}
	defer f.Close()
	if _, err := f.Write([]byte(`{"cmd":"` + cmd + `"}` + "\n")); err != nil {
		return trayReply{}, err
	}
	buf := make([]byte, 4096)
	n, err := f.Read(buf)
	if err != nil {
		return trayReply{}, err
	}
	var reply trayReply
	if err := json.Unmarshal(buf[:n], &reply); err != nil {
		return trayReply{}, err
	}
	return reply, nil
}

// buildCircleIcon creates a 16x16 32bpp DIB icon resource in memory with a solid circle.
func buildCircleIcon(r, g, b byte) windows.Handle {
	const w, h = 16, 16
	const headerSize = 40
	const xorSize = w * h * 4
	const andRowBytes = ((w + 31) / 32) * 4
	const andSize = andRowBytes * h
	buf := make([]byte, headerSize+xorSize+andSize)

	binary.LittleEndian.PutUint32(buf[0:4], headerSize)
	binary.LittleEndian.PutUint32(buf[4:8], uint32(w))
	binary.LittleEndian.PutUint32(buf[8:12], uint32(h*2))
	binary.LittleEndian.PutUint16(buf[12:14], 1)
	binary.LittleEndian.PutUint16(buf[14:16], 32)
	binary.LittleEndian.PutUint32(buf[20:24], xorSize+andSize)

	// Center circle radius ~6px in 16x16 grid
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			dx := (x*2 + 1) - w
			dy := (y*2 + 1) - h
			distSq := dx*dx + dy*dy
			off := headerSize + (y*w+x)*4
			if distSq <= 13*13 {
				buf[off+0] = b
				buf[off+1] = g
				buf[off+2] = r
				buf[off+3] = 255
				if distSq >= 10*10 {
					// Subtle crisp outline
					buf[off+0] = b / 2
					buf[off+1] = g / 2
					buf[off+2] = r / 2
				}
			}
		}
	}

	// 1bpp AND mask: 1 = transparent outside circle
	andOffset := headerSize + xorSize
	for y := 0; y < h; y++ {
		var mask uint16
		for x := 0; x < w; x++ {
			dx := (x*2 + 1) - w
			dy := (y*2 + 1) - h
			if dx*dx+dy*dy > 13*13 {
				mask |= 1 << (15 - x)
			}
		}
		rowOff := andOffset + y*andRowBytes
		buf[rowOff] = byte(mask >> 8)
		buf[rowOff+1] = byte(mask)
	}

	handle, _, _ := procCreateIconFromResEx.Call(
		uintptr(unsafe.Pointer(&buf[0])),
		uintptr(len(buf)),
		1,          // fIcon = TRUE
		0x00030000, // version
		w,
		h,
		0,
	)
	return windows.Handle(handle)
}

func shellOpenURL(rawURL string) {
	if !strings.HasPrefix(rawURL, "http://") && !strings.HasPrefix(rawURL, "https://") {
		return
	}
	procShellExecuteW.Call(
		0,
		uintptr(unsafe.Pointer(utf16Ptr("open"))),
		uintptr(unsafe.Pointer(utf16Ptr(rawURL))),
		0,
		0,
		swShowNormal,
	)
}

func runServiceControl(action string) {
	procShellExecuteW.Call(
		0,
		uintptr(unsafe.Pointer(utf16Ptr("runas"))),
		uintptr(unsafe.Pointer(utf16Ptr("sc.exe"))),
		uintptr(unsafe.Pointer(utf16Ptr(action+" MangoVpnAgent"))),
		0,
		swHide,
	)
}

func copyTip(dst *[128]uint16, text string) {
	u16, err := syscall.UTF16FromString(text)
	if err != nil {
		return
	}
	n := len(u16)
	if n > len(dst) {
		n = len(dst)
	}
	copy(dst[:], u16[:n])
	dst[len(dst)-1] = 0
}

func (a *trayApp) currentStateVisual() (windows.Handle, string) {
	if !a.reachable {
		return a.iconStopped, "MANGO VPN Agent - Service Stopped"
	}
	if a.status.State == "connected" {
		tip := fmt.Sprintf("MANGO VPN v%s - Connected (%s)", a.status.Version, a.status.AssignedIP)
		return a.iconConnected, tip
	}
	return a.iconReady, fmt.Sprintf("MANGO VPN v%s - Disconnected", a.status.Version)
}

func (a *trayApp) updateNotifyIcon(action uint32) {
	icon, tip := a.currentStateVisual()
	a.currentIcon = icon
	var nid notifyIconDataW
	nid.CbSize = uint32(unsafe.Sizeof(nid))
	nid.HWnd = a.hwnd
	nid.UID = 1
	nid.UFlags = nifMessage | nifIcon | nifTip
	nid.UCallbackMessage = wmTray
	nid.HIcon = uintptr(icon)
	copyTip(&nid.SzTip, tip)
	procShellNotifyIconW.Call(uintptr(action), uintptr(unsafe.Pointer(&nid)))
}

func (a *trayApp) refreshStatus() {
	reply, err := sendPipeCommand("status")
	if err != nil || !reply.OK {
		a.reachable = false
		a.status = trayStatus{}
	} else {
		a.reachable = true
		a.status = reply.Status
	}
	a.updateNotifyIcon(nimModify)
}

func (a *trayApp) showContextMenu() {
	a.refreshStatus()

	menu, _, _ := procCreatePopupMenu.Call()
	if menu == 0 {
		return
	}
	defer procDestroyMenu.Call(menu)

	info := "MANGO VPN Agent (Service Stopped)"
	stateText := "Status: Service not running"
	if a.reachable {
		info = "MANGO VPN Agent v" + a.status.Version
		if a.status.State == "connected" {
			stateText = fmt.Sprintf("Connected: %s (%s)", a.status.AssignedIP, a.status.Provider)
		} else {
			stateText = "Status: Disconnected (Ready)"
		}
	}

	procAppendMenuW.Call(menu, mfString|mfGrayed, 0, uintptr(unsafe.Pointer(utf16Ptr(info))))
	procAppendMenuW.Call(menu, mfString|mfGrayed, 0, uintptr(unsafe.Pointer(utf16Ptr(stateText))))
	procAppendMenuW.Call(menu, mfSeparator, 0, 0)

	openFlags := uint32(mfString)
	if !strings.HasPrefix(a.status.APIURL, "http://") && !strings.HasPrefix(a.status.APIURL, "https://") {
		openFlags |= mfGrayed
	}
	procAppendMenuW.Call(menu, uintptr(openFlags), idOpen, uintptr(unsafe.Pointer(utf16Ptr("Open Portal"))))

	discFlags := uint32(mfString)
	if !a.reachable || a.status.State != "connected" {
		discFlags |= mfGrayed
	}
	procAppendMenuW.Call(menu, uintptr(discFlags), idDisconnect, uintptr(unsafe.Pointer(utf16Ptr("Disconnect VPN"))))
	procAppendMenuW.Call(menu, mfSeparator, 0, 0)

	if a.reachable {
		procAppendMenuW.Call(menu, mfString, idService, uintptr(unsafe.Pointer(utf16Ptr("Stop Agent Service"))))
	} else {
		procAppendMenuW.Call(menu, mfString, idService, uintptr(unsafe.Pointer(utf16Ptr("Start Agent Service"))))
	}
	procAppendMenuW.Call(menu, mfString, idExit, uintptr(unsafe.Pointer(utf16Ptr("Stop Service && Exit"))))
	procAppendMenuW.Call(menu, mfSeparator, 0, 0)
	procAppendMenuW.Call(menu, mfString, idClose, uintptr(unsafe.Pointer(utf16Ptr("Close Tray Icon"))))

	var pt point
	procGetCursorPos.Call(uintptr(unsafe.Pointer(&pt)))
	procSetForegroundWindow.Call(a.hwnd)
	selected, _, _ := procTrackPopupMenu.Call(
		menu,
		tpmReturnCmd|tpmRightButton|tpmBottomAlign,
		uintptr(pt.X),
		uintptr(pt.Y),
		0,
		a.hwnd,
		0,
	)
	procPostMessageW.Call(a.hwnd, wmNull, 0, 0)

	switch selected {
	case idOpen:
		shellOpenURL(a.status.APIURL)
	case idDisconnect:
		_, _ = sendPipeCommand("disconnect")
		a.refreshStatus()
	case idService:
		if a.reachable {
			if a.status.TunnelActive {
				_, _ = sendPipeCommand("disconnect")
			}
			runServiceControl("stop")
		} else {
			runServiceControl("start")
		}
		a.refreshStatus()
	case idExit:
		if a.reachable && a.status.TunnelActive {
			_, _ = sendPipeCommand("disconnect")
		}
		runServiceControl("stop")
		procDestroyWindow.Call(a.hwnd)
	case idClose:
		procDestroyWindow.Call(a.hwnd)
	}
}

func wndProc(hwnd uintptr, uMsg uint32, wParam, lParam uintptr) uintptr {
	switch uMsg {
	case wmTray:
		event := uint32(lParam & 0xFFFF)
		if event == wmLButtonUp || event == wmRButtonUp || event == wmContextMenu {
			if appInstance != nil {
				appInstance.showContextMenu()
			}
		}
		return 0
	case wmTimer:
		if wParam == pollTimerID && appInstance != nil {
			appInstance.refreshStatus()
		}
		return 0
	case wmDestroy:
		procKillTimer.Call(hwnd, pollTimerID)
		if appInstance != nil {
			appInstance.updateNotifyIcon(nimDelete)
		}
		procPostQuitMessage.Call(0)
		return 0
	}
	ret, _, _ := procDefWindowProcW.Call(hwnd, uintptr(uMsg), wParam, lParam)
	return ret
}

func main() {
	mutex, _, _ := procCreateMutexW.Call(0, 0, uintptr(unsafe.Pointer(utf16Ptr(`Local\MangoVpnAgentTray`))))
	if mutex == 0 || windows.GetLastError() == windows.ERROR_ALREADY_EXISTS {
		return
	}
	defer windows.CloseHandle(windows.Handle(mutex))

	app := &trayApp{
		iconConnected: buildCircleIcon(16, 185, 129),  // emerald
		iconReady:     buildCircleIcon(245, 158, 11),  // amber
		iconStopped:   buildCircleIcon(148, 163, 184), // slate
	}
	appInstance = app
	defer func() {
		for _, icon := range []windows.Handle{app.iconConnected, app.iconReady, app.iconStopped} {
			if icon != 0 {
				procDestroyIcon.Call(uintptr(icon))
			}
		}
	}()

	hInst, _, _ := procGetModuleHandleW.Call(0)
	className := utf16Ptr("MangoVpnTrayWindowClass")
	wc := wndClassExW{
		CbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
		LpfnWndProc:   syscall.NewCallback(wndProc),
		HInstance:     hInst,
		LpszClassName: className,
	}
	procRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))

	hwnd, _, _ := procCreateWindowExW.Call(
		0,
		uintptr(unsafe.Pointer(className)),
		uintptr(unsafe.Pointer(utf16Ptr("MANGO VPN Tray"))),
		0,
		0, 0, 0, 0,
		0, 0, hInst, 0,
	)
	if hwnd == 0 {
		return
	}
	app.hwnd = hwnd
	app.updateNotifyIcon(nimAdd)
	app.refreshStatus()
	procSetTimer.Call(hwnd, pollTimerID, pollIntervalMs, 0)

	var m msg
	for {
		ret, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
		if int32(ret) <= 0 {
			break
		}
		procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
		procDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
	}
}
