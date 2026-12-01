; MANGO VPN Agent - Windows installer (NSIS, Modern UI 2)
;
; Build (done by scripts/package-agent.sh):
;   makensis -DVERSION=2.0.0 -DAGENT_WINDOWS_BIN=<path>\mango-agent.exe -DOUT_FILE=<path>\setup.exe mango-agent.nsi
;
; Silent / CLI parameters (passed to the installer):
;   /S                     silent install (custom API page is skipped)
;   /API_URL=https://...   optional portal/API URL (default: blank, zero-config /pair flow)
;   /ORIGIN=https://...    optional allowed portal origin
;   /CA_CERT=C:\path.pem   optional custom CA certificate for the API
;   /LOCK=1                lock the agent config after install

Unicode true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
!include "nsDialogs.nsh"

!ifndef VERSION
  !define VERSION "2.0.0"
!endif

!ifndef OUT_FILE
  !define OUT_FILE "mango-agent-setup-${VERSION}.exe"
!endif

!ifndef AGENT_WINDOWS_BIN
  !error "AGENT_WINDOWS_BIN must point to the built mango-agent.exe (-DAGENT_WINDOWS_BIN=...)"
!endif
!ifndef AGENT_TRAY_BIN
  !error "AGENT_TRAY_BIN must point to the built mango-agent-tray.exe (-DAGENT_TRAY_BIN=...)"
!endif

!define APP_NAME "MANGO VPN Agent"
!define PUBLISHER "MANGO VPN"
!define SERVICE_NAME "MangoVpnAgent"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MangoVpnAgent"
!define WG_MSI_URL "https://download.wireguard.com/windows-client/wireguard-amd64-0.5.3.msi"

Name "${APP_NAME}"
OutFile "${OUT_FILE}"
InstallDir "$PROGRAMFILES64\MangoVPN"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
ShowInstDetails show
ShowUninstDetails show
BrandingText "${PUBLISHER}"

Var ApiUrl
Var ApiText
Var ApiDialog
Var Origin
Var CaCertPath
Var LockConfig
Var IsUpgrade

!insertmacro GetParameters
!insertmacro GetOptions

!define MUI_ABORTWARNING

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
Page custom ApiPageCreate ApiPageLeave
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Function .onInit
	SetShellVarContext all
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "${APP_NAME} requires 64-bit Windows."
    Abort
  ${EndIf}
  SetRegView 64

  ${GetParameters} $R0
  ${GetOptions} $R0 "/API_URL=" $ApiUrl
  ${GetOptions} $R0 "/ORIGIN=" $Origin
  ${GetOptions} $R0 "/CA_CERT=" $CaCertPath
	${GetOptions} $R0 "/LOCK=" $LockConfig
	IfFileExists "$SYSDIR\..\ProgramData\MangoVPN\config.json" 0 +2
	StrCpy $IsUpgrade "1"
FunctionEnd

Function ApiPageCreate
	IfSilent 0 +2
	Abort
	${If} $IsUpgrade == "1"
	${AndIf} $ApiUrl == ""
		Abort
	${EndIf}

  nsDialogs::Create 1018
  Pop $ApiDialog
  ${If} $ApiDialog == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 28u "Optional: enter the MANGO VPN portal / API URL for this endpoint. Leave blank to skip; the agent then pairs through browser approval (/pair)."
  Pop $0
  ${NSD_CreateLabel} 0 40u 100% 12u "Portal / API URL (https://...)"
  Pop $0
  ${NSD_CreateText} 0 56u 100% 12u "$ApiUrl"
  Pop $ApiText

  nsDialogs::Show
FunctionEnd

Function ApiPageLeave
  ${NSD_GetText} $ApiText $ApiUrl
  ${If} $ApiUrl != ""
    StrCpy $R0 $ApiUrl 8
    ${If} $R0 != "https://"
      StrCpy $R0 $ApiUrl 7
      ${If} $R0 != "http://"
        MessageBox MB_OK|MB_ICONEXCLAMATION "The portal / API URL must start with https:// (http:// is accepted for local labs)."
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
FunctionEnd

Function WireGuardFail
  MessageBox MB_OK|MB_ICONSTOP "WireGuard could not be installed or verified (Authenticode signer must be WireGuard LLC). Install WireGuard from https://www.wireguard.com/install/ and run this installer again. Nothing was installed."
  Abort
FunctionEnd

Section "Prerequisite: WireGuard" SecWireGuard
  SectionIn RO

  DetailPrint "Checking for WireGuard..."
  IfFileExists "$PROGRAMFILES64\WireGuard\wireguard.exe" WgReady
  IfFileExists "$EXEDIR\wireguard-amd64.msi" WgBundled WgDownload

WgDownload:
  StrCpy $R1 "$TEMP\wireguard-amd64.msi"
  DetailPrint "Downloading WireGuard from ${WG_MSI_URL}"
  nsExec::ExecToLog "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command $\"$$ErrorActionPreference = 'Stop'; [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '${WG_MSI_URL}' -OutFile '$R1'$\""
  Pop $0
  ${If} $0 != 0
    Call WireGuardFail
  ${EndIf}
  Goto WgVerify

WgBundled:
  StrCpy $R1 "$EXEDIR\wireguard-amd64.msi"

WgVerify:
  DetailPrint "Verifying WireGuard Authenticode signature..."
  nsExec::ExecToLog "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command $\"$$sig = Get-AuthenticodeSignature -LiteralPath '$R1'; if ($$sig.Status -eq 'Valid' -and $$sig.SignerCertificate.Subject -like '*WireGuard LLC*') { exit 0 }; exit 1$\""
  Pop $0
  ${If} $0 != 0
    Call WireGuardFail
  ${EndIf}

  DetailPrint "Installing WireGuard silently..."
  ExecWait '"$SYSDIR\msiexec.exe" /i "$R1" /qn /norestart' $0
  ${If} $0 != 0
  ${AndIf} $0 != 3010
    Call WireGuardFail
  ${EndIf}
  IfFileExists "$PROGRAMFILES64\WireGuard\wireguard.exe" WgReady
  Call WireGuardFail

WgReady:
SectionEnd

Section "MANGO VPN Agent" SecAgent
	Call StopServiceAndWait
	SetOutPath "$INSTDIR"
	File /oname=mango-agent.exe "${AGENT_WINDOWS_BIN}"
	File /oname=mango-agent-tray.exe "${AGENT_TRAY_BIN}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKLM "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINST_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKLM "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\mango-agent.exe"
	WriteRegStr HKLM "${UNINST_KEY}" "UninstallString" "$\"$INSTDIR\Uninstall.exe$\""
  WriteRegStr HKLM "${UNINST_KEY}" "QuietUninstallString" "$\"$INSTDIR\Uninstall.exe$\" /S"
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoModify" 1
	WriteRegDWORD HKLM "${UNINST_KEY}" "NoRepair" 1
	WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "MangoVpnAgentTray" "$INSTDIR\mango-agent-tray.exe"
	CreateDirectory "$SMPROGRAMS\MANGO VPN"
	CreateShortCut "$SMPROGRAMS\MANGO VPN\MANGO VPN Tray.lnk" "$INSTDIR\mango-agent-tray.exe"

  StrCpy $R2 "$\"$INSTDIR\mango-agent.exe$\" install"
  ${If} $ApiUrl != ""
    StrCpy $R2 "$R2 --api $\"$ApiUrl$\""
  ${EndIf}
  ${If} $Origin != ""
    StrCpy $R2 "$R2 --origin $\"$Origin$\""
  ${EndIf}
  ${If} $CaCertPath != ""
    StrCpy $R2 "$R2 --ca-cert $\"$CaCertPath$\""
  ${EndIf}
  ${If} $LockConfig == "1"
    StrCpy $R2 "$R2 --lock"
  ${EndIf}

  DetailPrint "Registering the ${SERVICE_NAME} service..."
  ExecWait "$R2" $0
	${If} $0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "Failed to register the ${SERVICE_NAME} service (exit code $0). Fix the cause and run this installer again, or remove ${APP_NAME} from Apps & Features."
    Abort
	${EndIf}
	IfSilent 0 +2
	Exec '"$SYSDIR\cmd.exe" /c start "" "$INSTDIR\mango-agent-tray.exe"'
SectionEnd

Function StopServiceAndWait
	nsExec::ExecToLog 'taskkill.exe /F /IM mango-agent-tray.exe'
	Pop $0
	nsExec::ExecToLog 'sc.exe stop ${SERVICE_NAME}'
	Pop $0
	nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$deadline=(Get-Date).AddSeconds(15); while ((Get-Date) -lt $$deadline) { $$q=sc.exe query ${SERVICE_NAME} 2>$$null; if ($$LASTEXITCODE -ne 0 -or $$q -match "STOPPED") { exit 0 }; Start-Sleep -Milliseconds 250 }; exit 1"'
	Pop $0
FunctionEnd

Function un.StopServiceAndWait
	nsExec::ExecToLog 'taskkill.exe /F /IM mango-agent-tray.exe'
	Pop $0
	nsExec::ExecToLog 'sc.exe stop ${SERVICE_NAME}'
	Pop $0
	nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$deadline=(Get-Date).AddSeconds(15); while ((Get-Date) -lt $$deadline) { $$q=sc.exe query ${SERVICE_NAME} 2>$$null; if ($$LASTEXITCODE -ne 0 -or $$q -match "STOPPED") { exit 0 }; Start-Sleep -Milliseconds 250 }; exit 1"'
	Pop $0
FunctionEnd

Function un.onInit
	SetShellVarContext all
  SetRegView 64
FunctionEnd

Section "un.Uninstall" SecUninstall
	DetailPrint "Stopping the ${SERVICE_NAME} service..."
	Call un.StopServiceAndWait

  IfFileExists "$INSTDIR\mango-agent.exe" 0 +2
  ExecWait '"$INSTDIR\mango-agent.exe" uninstall' $0

	Delete /REBOOTOK "$INSTDIR\mango-agent.exe"
	Delete /REBOOTOK "$INSTDIR\mango-agent-tray.exe"
	Delete /REBOOTOK "$INSTDIR\Uninstall.exe"
	DeleteRegValue HKLM "Software\Microsoft\Windows\CurrentVersion\Run" "MangoVpnAgentTray"
	Delete "$SMPROGRAMS\MANGO VPN\MANGO VPN Tray.lnk"
	RMDir "$SMPROGRAMS\MANGO VPN"
  RMDir "$INSTDIR"

  DeleteRegKey HKLM "${UNINST_KEY}"
SectionEnd
