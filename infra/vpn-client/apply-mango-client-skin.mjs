#!/usr/bin/env node
/**
 * Deterministic source-level Mango Consultant skinning & updater hardening for
 * NetBird Windows VPN Client (v0.84.x, BSD-3-Clause).
 *
 * Every replacement asserts its target anchor exists so upstream drift fails
 * loudly at Docker build time rather than silently shipping unbranded or
 * auto-overwritable binaries.
 */
import fs from "node:fs";
import path from "node:path";

const srcRoot = path.resolve(process.argv[2] || ".");
const skinRoot = path.resolve(process.argv[3] || ".");

const mgmtUrl = (process.env.MANGO_DEFAULT_MANAGEMENT_URL || "https://admin.mango.local:443").trim();
const adminUrl = (process.env.MANGO_DEFAULT_ADMIN_URL || "https://portal.mango.local").trim();
const updatesBaseUrl = (process.env.MANGO_UPDATES_BASE_URL || "https://admin.mango.local/downloads")
  .trim()
  .replace(/\/+$/, "");

function readUtf8(relPath) {
  const full = path.join(srcRoot, relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing expected upstream file: ${relPath}`);
  }
  return fs.readFileSync(full, "utf8");
}

function writeUtf8(relPath, content) {
  const full = path.join(srcRoot, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
}

function replaceExact(relPath, replacements) {
  let text = readUtf8(relPath);
  for (const [needle, replacement] of replacements) {
    if (!text.includes(needle)) {
      throw new Error(`Anchor not found in ${relPath}:\n  ${JSON.stringify(needle)}`);
    }
    text = text.replace(needle, replacement);
  }
  writeUtf8(relPath, text);
}

// 1. Tailwind v4 @theme palette in client/ui/frontend/src/globals.css
replaceExact("client/ui/frontend/src/globals.css", [
  [
    `    --color-netbird-50: #fff6ed;
    --color-netbird-100: #feecd6;
    --color-netbird-150: #ffdfb8;
    --color-netbird-200: #ffd4a6;
    --color-netbird-300: #fab677;
    --color-netbird-400: #f68330;
    --color-netbird-500: #f46d1b;
    --color-netbird-600: #e55311;
    --color-netbird-700: #be3e10;
    --color-netbird-800: #973215;
    --color-netbird-900: #7a2b14;
    --color-netbird-950: #421308;
    --color-netbird: #f68330;`,
    `    --color-netbird-50: #f3faeb;
    --color-netbird-100: #e2f3ce;
    --color-netbird-150: #d1ecaf;
    --color-netbird-200: #bce38c;
    --color-netbird-300: #9fd45e;
    --color-netbird-400: #86c341;
    --color-netbird-500: #68bb45;
    --color-netbird-600: #4e9f36;
    --color-netbird-700: #3d7f2a;
    --color-netbird-800: #326624;
    --color-netbird-900: #29531f;
    --color-netbird-950: #142d0e;
    --color-netbird: #68bb45;`,
  ],
  [
    `    --background-image-conic-netbird: conic-gradient(
        from 0deg,
        #e55311 0%,
        #f68330 10%,
        #e55311 20%,
        #e55311 100%
    );`,
    `    --background-image-conic-netbird: conic-gradient(
        from 0deg,
        #4e9f36 0%,
        #86c341 10%,
        #68bb45 20%,
        #4e9f36 100%
    );`,
  ],
]);

// 2. Window & HTML titles + Wails build metadata
replaceExact("client/ui/main.go", [[`Title:  "NetBird",`, `Title:  "MANGO VPN",`]]);
replaceExact("client/ui/frontend/index.html", [[`<title>NetBird</title>`, `<title>MANGO VPN</title>`]]);
replaceExact("client/ui/build/config.yml", [
  [`companyName: "NetBird GmbH"`, `companyName: "Mango Consultant"`],
  [`productName: "NetBird"`, `productName: "MANGO VPN"`],
  [`description: "NetBird desktop client"`, `description: "MANGO VPN Desktop Client"`],
  [`copyright: "NetBird GmbH"`, `copyright: "Mango Consultant (Powered by NetBird BSD-3-Clause)"`],
]);

// 3. Default Management URL prefill + skip first-run server-selection prompt
replaceExact("client/internal/profilemanager/config.go", [
  [`DefaultManagementURL = "https://api.netbird.io:443"`, `DefaultManagementURL = ${JSON.stringify(mgmtUrl)}`],
  [`DefaultAdminURL = "https://app.netbird.io:443"`, `DefaultAdminURL = ${JSON.stringify(adminUrl)}`],
]);

replaceExact("client/ui/frontend/src/hooks/useManagementUrl.ts", [
  [`export const CLOUD_MANAGEMENT_URL = "https://api.netbird.io:443";`, `export const CLOUD_MANAGEMENT_URL = ${JSON.stringify(mgmtUrl)};`],
]);

replaceExact("client/ui/frontend/src/modules/welcome/WelcomeDialog.tsx", [
  [
    `function shouldShowManagementStep(
    activeProfileId: string,
    email: string,
    managementUrl: string,
    managedManagementUrl: string,
): boolean {
    if (managedManagementUrl) return false;
    // The default profile's ID equals the literal "default", so this check
    // holds whether we pass an ID or the legacy name.
    if (activeProfileId !== "default") return false;
    if (email.trim() !== "") return false;
    return isNetbirdCloud(managementUrl);
}`,
    `function shouldShowManagementStep(
    _activeProfileId: string,
    _email: string,
    _managementUrl: string,
    _managedManagementUrl: string,
): boolean {
    // MANGO VPN pre-bakes the company Management URL out of the box so end users
    // never face a Cloud vs Self-hosted server URL wizard on first launch.
    void isNetbirdCloud;
    return false;
}`,
  ],
]);

// 4. Neutralize & redirect upstream pkgs.netbird.io / GitHub auto-overwrite paths
replaceExact("version/update.go", [
  [
    `versionURL = "https://pkgs.netbird.io/releases/latest/version"`,
    `versionURL = ${JSON.stringify(`${updatesBaseUrl}/latest-version`)}`,
  ],
  [
    `func (u *Update) StartFetcher() {`,
    `func (u *Update) StartFetcher() {\n\t// Disabled by default in MANGO VPN builds so upstream NetBird releases never overwrite company branding;\n\t// minimum client versions are enforced via NetBird Posture Check + Companion Portal download.\n\tif true {\n\t\treturn\n\t}`,
  ],
]);

replaceExact("version/url_windows.go", [
  [
    `\turlWinExe    = "https://pkgs.netbird.io/windows/x64"\n\turlWinExeArm = "https://pkgs.netbird.io/windows/arm64"`,
    `\turlWinExe    = ${JSON.stringify(`${updatesBaseUrl}/mango-vpn-setup.exe`)}\n\turlWinExeArm = ${JSON.stringify(`${updatesBaseUrl}/mango-vpn-setup.exe`)}`,
  ],
]);

replaceExact("version/url.go", [
  [
    `downloadURL = "https://app.netbird.io/install"`,
    `downloadURL = ${JSON.stringify(`${updatesBaseUrl}/mango-vpn-setup.exe`)}`,
  ],
]);

replaceExact("client/internal/updater/installer/repourl_prod.go", [
  [
    `DefaultSigningKeysBaseURL = "https://publickeys.netbird.io/artifact-signatures"`,
    `DefaultSigningKeysBaseURL = ${JSON.stringify(`${updatesBaseUrl}/artifact-signatures`)}`,
  ],
]);

replaceExact("client/internal/updater/installer/installer_run_windows.go", [
  [
    `\tmsiDownloadURL = "https://github.com/netbirdio/netbird/releases/download/v%version/netbird_installer_%version_windows_%arch.msi"\n\texeDownloadURL = "https://github.com/netbirdio/netbird/releases/download/v%version/netbird_installer_%version_windows_%arch.exe"`,
    `\tmsiDownloadURL = ${JSON.stringify(`${updatesBaseUrl}/mango-vpn-setup.exe`)}\n\texeDownloadURL = ${JSON.stringify(`${updatesBaseUrl}/mango-vpn-setup.exe`)}`,
  ],
]);

replaceExact("client/internal/updater/manager.go", [
  [
    `func (m *Manager) shouldUpdate(updateVersion *v.Version, forceUpdate bool) bool {`,
    `func (m *Manager) shouldUpdate(updateVersion *v.Version, forceUpdate bool) bool {\n\t// Prevent automatic unbranded self-overwrite; administrators enforce upgrades via Posture Check.\n\tif true {\n\t\treturn false\n\t}`,
  ],
]);

replaceExact("client/ui/frontend/src/components/empty-state/DaemonOutdatedOverlay.tsx", [
  [
    `const RC_RELEASES_URL = "https://pkgs.netbird.io/releases/rc";`,
    `const RC_RELEASES_URL = ${JSON.stringify(updatesBaseUrl)};`,
  ],
]);

// 5. English brand polish + Thai (th) locale registration
const enPath = "client/ui/i18n/locales/en/common.json";
const enJson = JSON.parse(readUtf8(enPath));
const brandOverridesEn = {
  "tray.tooltip": "MANGO VPN",
  "tray.menu.open": "Open MANGO VPN",
  "tray.menu.quit": "Quit MANGO VPN",
  "common.netbird": "MANGO VPN",
  "notConnected.description":
    "Connect to MANGO VPN first to view detailed information about your peers, network resources, and exit nodes.",
  "connect.toggle.label": "Toggle MANGO VPN connection",
  "settings.general.autostart.label": "Launch MANGO VPN at Login",
  "settings.general.language.help": "Choose the display language for MANGO VPN (Thai / English).",
  "settings.general.management.cloud": "MANGO Default",
  "settings.about.client": "MANGO VPN Client v{version}",
  "settings.about.clientName": "MANGO VPN Client",
  "settings.about.copyright": "© {year} Mango Consultant • Powered by NetBird (BSD-3-Clause)",
  "window.title.welcome": "Welcome to MANGO VPN",
  "welcome.title": "Look for MANGO VPN in your tray",
  "welcome.titleMac": "Look for MANGO VPN in your menu bar",
  "welcome.description":
    "MANGO VPN lives in your system tray. Click the Mango icon to connect, switch language, or open settings.",
  "welcome.management.title": "Set up MANGO VPN",
  "welcome.management.cloud.title": "MANGO Server",
};
for (const [k, msg] of Object.entries(brandOverridesEn)) {
  if (enJson[k]) {
    enJson[k].message = msg;
  }
}
writeUtf8(enPath, JSON.stringify(enJson, null, 4) + "\n");

const thSrcPath = path.join(skinRoot, "locales/th/common.json");
if (!fs.existsSync(thSrcPath)) {
  throw new Error(`Missing Thai locale bundle at ${thSrcPath}`);
}
const thJson = JSON.parse(fs.readFileSync(thSrcPath, "utf8"));
// Ensure every upstream English key exists in th/common.json with matching {placeholders}
const placeholderRe = /\{[a-zA-Z0-9_]+\}/g;
for (const [key, enEntry] of Object.entries(enJson)) {
  if (!thJson[key] || typeof thJson[key].message !== "string" || !thJson[key].message.trim()) {
    thJson[key] = { message: enEntry.message, description: enEntry.description };
  } else {
    const enVars = (enEntry.message.match(placeholderRe) || []).sort();
    const thVars = (thJson[key].message.match(placeholderRe) || []).sort();
    if (enVars.join(",") !== thVars.join(",")) {
      throw new Error(
        `Placeholder mismatch in locales/th/common.json for key "${key}": expected [${enVars.join(", ")}], got [${thVars.join(", ")}]`,
      );
    }
  }
}
writeUtf8("client/ui/i18n/locales/th/common.json", JSON.stringify(thJson, null, 4) + "\n");

const indexPath = "client/ui/i18n/locales/_index.json";
const indexJson = JSON.parse(readUtf8(indexPath));
if (!indexJson.languages.some((l) => l.code === "th")) {
  indexJson.languages.splice(1, 0, {
    code: "th",
    displayName: "ไทย",
    englishName: "Thai",
  });
}
writeUtf8(indexPath, JSON.stringify(indexJson, null, 4) + "\n");

// 6. BSD-3-Clause attribution notice bundled into the installer directory
const thirdPartyNotice = `MANGO VPN Windows Client
========================

Custom company-branded build for Mango Consultant Co., Ltd.

Open-Source Attribution (BSD-3-Clause)
--------------------------------------
This client software is built upon the open-source NetBird desktop client and
daemon (https://github.com/netbirdio/netbird, client/ and client/ui/),
licensed under the BSD 3-Clause License:

  Copyright (c) 2022-2026, NetBird GmbH and NetBird Authors.
  All rights reserved.

See LICENSE in the installation directory for the full BSD 3-Clause license text.
WireGuard and Wintun (wintun.dll) are trademarks and signed binaries of
Jason A. Donenfeld / WireGuard LLC.
`;
writeUtf8("THIRD-PARTY-NOTICES.txt", thirdPartyNotice);

// 7. Patch client/installer.nsis for MANGO VPN branding + Linux makensis path separators
// Keep INSTALL_DIR ($PROGRAMFILES64\Netbird), MAIN_APP_EXE (Netbird), UI_APP_EXE (Netbird-ui),
// and service name intact so NetBird named-pipe IPC and lab/CLI scripts remain 100% compatible.
replaceExact("client/installer.nsis", [
  [`!define COMP_NAME "Netbird"`, `!define COMP_NAME "Mango Consultant"`],
  [`!define WEB_SITE "Netbird.io"`, `!define WEB_SITE "mangoconsultant.com"`],
  [
    `!define COPYRIGHT "Netbird Authors, 2022-2026"`,
    `!define COPYRIGHT "Mango Consultant (Powered by NetBird Authors, BSD-3-Clause)"`,
  ],
  [
    `!define DESCRIPTION "Connect your devices into a secure WireGuard-based overlay network with SSO, MFA, and granular access controls."`,
    `!define DESCRIPTION "MANGO VPN Client — Secure WireGuard VPN access with SSO & MFA"`,
  ],
  [`!define INSTALLER_NAME "netbird-installer.exe"`, `!define INSTALLER_NAME "mango-vpn-setup.exe"`],
  [`!define ICON "ui\\\\build\\\\windows\\\\icon.ico"`, `!define ICON "ui/build/windows/icon.ico"`],
  [`!define BANNER "ui\\\\build\\\\banner.bmp"`, `!define BANNER "ui/build/banner.bmp"`],
  [`!define LICENSE_DATA "..\\\\LICENSE"`, `!define LICENSE_DATA "../LICENSE"`],
  [`!define UI_APP_NAME "Netbird UI"`, `!define UI_APP_NAME "MANGO VPN"`],
  [`Name "\${APP_NAME}"`, `Name "MANGO VPN"`],
  [`Caption "\${APP_NAME}"`, `Caption "MANGO VPN Setup"`],
  [`OutFile "..\\\\\${INSTALLER_NAME}"`, `OutFile "../\${INSTALLER_NAME}"`],
  [`BrandingText "\${APP_NAME}"`, `BrandingText "MANGO VPN"`],
  [
    `        File /r "..\\\\dist\\\\netbird_windows_arm64\\\\"
    !else
        File /r "..\\\\dist\\\\netbird_windows_amd64\\\\"
    !endif
    File "..\\\\client\\\\ui\\\\assets\\\\netbird.png"`,
    `        File /r "../dist/netbird_windows_arm64/"
    !else
        File /r "../dist/netbird_windows_amd64/"
    !endif
    File "../client/ui/assets/netbird.png"
    File "../LICENSE"
    File "../THIRD-PARTY-NOTICES.txt"`,
  ],
  [
    `WriteRegStr \${REG_ROOT} "\${UNINSTALL_PATH}"  "DisplayName" "\${APP_NAME}"`,
    `WriteRegStr \${REG_ROOT} "\${UNINSTALL_PATH}"  "DisplayName" "MANGO VPN"`,
  ],
  [
    `CreateShortCut "$SMPROGRAMS\\\${APP_NAME}.lnk" "$INSTDIR\\\${UI_APP_EXE}"
CreateShortCut "$DESKTOP\\\${APP_NAME}.lnk" "$INSTDIR\\\${UI_APP_EXE}"`,
    `CreateShortCut "$SMPROGRAMS\\MANGO VPN.lnk" "$INSTDIR\\\${UI_APP_EXE}.exe"
CreateShortCut "$DESKTOP\\MANGO VPN.lnk" "$INSTDIR\\\${UI_APP_EXE}.exe"`,
  ],
  [
    `Delete "$DESKTOP\\\${APP_NAME}.lnk"
Delete "$SMPROGRAMS\\\${APP_NAME}.lnk"`,
    `Delete "$DESKTOP\\MANGO VPN.lnk"
Delete "$SMPROGRAMS\\MANGO VPN.lnk"
Delete "$DESKTOP\\\${APP_NAME}.lnk"
Delete "$SMPROGRAMS\\\${APP_NAME}.lnk"`,
  ],
  [
    `ShellExecAsUser::ShellExecAsUser "" "$DESKTOP\\\${APP_NAME}.lnk"`,
    `ShellExecAsUser::ShellExecAsUser "" "$DESKTOP\\MANGO VPN.lnk"`,
  ],
]);

console.log("[mango-client-skin] Applied Mango Consultant skin, th/en i18n, default Management URL, and updater lock.");
