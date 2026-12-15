# MANGO VPN — Windows `VPN Client` Cross-Build (`infra/vpn-client/`)

Reproducible Linux Docker → Windows `amd64` cross-compilation pipeline for the Mango-branded Windows **`VPN Client`** (`mango-vpn-setup.exe`), per [ADR-0006](../../docs/adr/0006-full-surface-mango-branding.md).

## License & Attribution (`BSD-3-Clause`)
- Upstream `github.com/netbirdio/netbird` `client/` (`netbird.exe`) and `client/ui/` (`netbird-ui.exe` Wails v3 + React + Tailwind v4) are permissive **`BSD-3-Clause`**.
- The installer bundles upstream `LICENSE` and `THIRD-PARTY-NOTICES.txt` in `$INSTDIR`, alongside WireGuard LLC's Microsoft-signed `wintun.dll`.

## Key Customizations
- **Visual Skin**: Mango Consultant Leaf Green (`#86C341` / `#68BB45` / `#4E9F36`) + Charcoal (`#231F20`) palette, custom vector logos, multi-size Windows `.ico`, NSIS setup banner, and system-tray state icons.
- **Native Thai + English (`th` / `en`)**: Ships `locales/th/common.json` registered in `_index.json`.
- **Zero-URL First-Run UX**: Pre-bakes `MANGO_DEFAULT_MANAGEMENT_URL` (default `https://admin.mango.local:443`) and skips the Cloud vs Self-hosted prompt on first launch.
- **Updater Lock**: Redirects update/download URLs to `MANGO_UPDATES_BASE_URL` and disables upstream `pkgs.netbird.io` background polling so upstream NetBird releases never overwrite Mango branding.
- **Test-Drive Signing Fast Path**: Ships unsigned by default (end users click Windows SmartScreen *"More info → Run anyway"*; `lab/windows/Install-MangoVpnLab.ps1` verifies `SHA256SUMS.txt` automatically).

## Building
```bash
./infra/scripts/build-vpn-client.sh
```
Exports `mango-vpn-setup.exe`, `netbird-installer.exe`, `SHA256SUMS.txt`, and `version.json` into `infra/downloads/`.
