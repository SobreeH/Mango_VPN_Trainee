# ADR-0006 Phased Execution & Stop-and-Verify Plan (Downstream Agents)

- **Spec Issue**: [#158](https://github.com/SobreeH/Mango_VPN_Trainee/issues/158)
- **Architecture Decision**: [ADR-0006](./0006-full-surface-mango-branding.md)
- **Rule for Downstream Agents**: Execute **one phase at a time** and **STOP** at each phase's verification gate for human sign-off before advancing to the next phase. Never modify `netbird-server` source code and never vendor upstream NetBird repositories into Git.

---

## Rollout Phase A — Shared Contract, Glossary & Guardrails (`shared-contract`)

- **Owner**: Shared (`@SobreeH` + `@Muhammadfarid09`)
- **Allowed Paths**: `GLOSSARY.md`, `docs/adr/**`, `contracts/netbird-integration.md`, `AGENTS.md`, `README.md`, `docs/capstone/**`
- **Deliverables**:
  1. Canonical **`VPN Client`** definition in `GLOSSARY.md` (distinct from **`VPN Peer`**).
  2. `docs/adr/0006-full-surface-mango-branding.md` + partial-supersession note in `docs/adr/0003-open-source-vpn-foundation.md`.
  3. Updated `contracts/netbird-integration.md` (`/downloads/mango-dashboard-source.tar.gz`, `/downloads/mango-vpn-setup.exe`, `SHA256SUMS.txt`, `version.json`, optional `theme/dashboard/` & `theme/vpn-client/` overrides, SmartScreen `"More info → Run anyway"` test-drive workflow).
  4. Updated `AGENTS.md` (`< 24,000` bytes) and capstone docs (`README.md`, `OPERATIONS-GUIDE.md`, `TRACEABILITY-MATRIX.md`).
- **Stop & Verify Gate A**:
  - `wc -c < AGENTS.md` (`< 24000`)
  - CI `Hygiene, Secret & Track Guardrails` green + partner `APPROVED` review on the `shared-contract` PR.

---

## Rollout Phase B — Mango-Skinned `Admin Dashboard` & `AGPL-3.0` Source Offer (`track:b`)

- **Owner**: Track B (`@SobreeH`)
- **Allowed Paths**: `infra/dashboard/**`, `infra/docker-compose*.yml`, `infra/nginx/**`, `infra/scripts/smoke-e2e.sh`, `infra/.env.example`, `infra/README.md`
- **Deliverables**:
  1. Reproducible multi-stage build (`infra/dashboard/Dockerfile`, pinned `netbirdio/dashboard:v2.100.0`) applying `"MANGO VPN Admin"` title, Mango Leaf Green (`#68BB45` / `#86C341` / `#4E9F36`) Tailwind palette, light/dark Mango SVG logos & favicons, and an `AGPL-3.0` Section 13 source download notice while keeping upstream English IT Admin UI labels.
  2. Nginx routing for `/downloads/mango-dashboard-source.tar.gz` across HTTP, TLS Lab, and AWS Production configs, while preserving `/mango-theme/theme.css` `sub_filter` injection.
- **Stop & Verify Gate B**:
  ```bash
  docker compose -f infra/docker-compose.yml build dashboard
  docker compose -f infra/docker-compose.yml --profile companion up -d
  curl -fsSI -H 'Host: admin.mango.localhost:8080' http://127.0.0.1:8080/downloads/mango-dashboard-source.tar.gz
  ```
  - Visually confirm Mango logos, favicon, `"MANGO VPN Admin"` tab title, Leaf Green buttons, and the working `AGPL-3.0` source download link in browser at `http://admin.mango.localhost:8080`.

---

## Rollout Phase C — Mango-Skinned Windows `VPN Client` Cross-Build & `"Run anyway"` Onboarding (`track:b`)

- **Owner**: Track B (`@SobreeH`)
- **Allowed Paths**: `infra/vpn-client/**`, `infra/scripts/build-vpn-client.sh`, `lab/scripts/stage-offline-bundle.sh`, `lab/windows/*.ps1`, `lab/README.md`
- **Deliverables**:
  1. Dockerized Linux → Windows `amd64` cross-build (`infra/vpn-client/Dockerfile`, pinned `netbirdio/netbird:v0.84.1` `BSD-3-Clause` `client/` + `client/ui/`):
     - Mango SVG lockups, multi-size `.ico`, NSIS `.bmp` banner, and 52 exact-dimension system-tray/menu PNGs.
     - Complete **Thai (`locales/th/common.json`, 499/499 keys)** + English localization passing `check-translations.mjs`.
     - Pre-configured `MANGO_DEFAULT_MANAGEMENT_URL` skipping the first-run Cloud vs. Self-hosted wizard.
     - Neutralized `pkgs.netbird.io` auto-updater redirected to `MANGO_UPDATES_BASE_URL` so upstream NetBird releases never overwrite Mango's skin.
     - Bundled Microsoft/WireGuard-signed `wintun.dll` + `BSD-3-Clause` `LICENSE` & `THIRD-PARTY-NOTICES.txt`.
  2. `infra/scripts/build-vpn-client.sh` exporting `mango-vpn-setup.exe`, compatibility `netbird-installer.exe`, `SHA256SUMS.txt`, and `version.json` into `infra/downloads/`.
  3. `lab/windows/Install-MangoVpnLab.ps1` updated to enforce strict `SHA256SUMS.txt` verification while allowing unsigned test-drive installs (`"More info → Run anyway"`) by default (with `-RequireAuthenticode` opt-in for signed production builds).
- **Stop & Verify Gate C**:
  ```bash
  ./infra/scripts/build-vpn-client.sh
  file infra/downloads/mango-vpn-setup.exe
  (cd infra/downloads && sha256sum -c SHA256SUMS.txt)
  ```
  - Test-drive install `mango-vpn-setup.exe` on a Windows 10/11 `Device` (browser download → SmartScreen *"More info → Run anyway"*, or `Install-MangoVpnLab.ps1`), verify Mango tray icon, Thai (`ไทย`) ↔ English switch, zero server-URL prompt, and OIDC + TOTP MFA `VPN Session` connection.

---

## Rollout Phase D — `Companion Portal` Copy & Optional Brand Overrides (`track:a`)

- **Owner**: Track A (`@Muhammadfarid09` / Rain)
- **Allowed Paths**: `apps/companion/**`, `theme/**`
- **Deliverables**:
  1. Update `apps/companion/messages/th.json`, `apps/companion/messages/en.json`, and `setup` / `posture-banner` copy to reference **MANGO VPN Client** (`mango-vpn-setup.exe`) and display a concise Windows SmartScreen *"More info → Run anyway"* test-drive hint.
  2. Optional: Add designer-refined SVGs/icons under `theme/dashboard/` and `theme/vpn-client/` (automatically picked up by `infra/dashboard/Dockerfile` and `infra/vpn-client/Dockerfile`).
- **Stop & Verify Gate D**:
  ```bash
  cd apps/companion && npm run lint && npm run typecheck && npm test && npm run build
  ```
  - Full-stack CI (`companion-ci` + `integration-smoke-ci`) green.
