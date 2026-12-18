# Reproducible Linux-to-Windows amd64 Cross-Build for MANGO VPN Client (ADR-0006)
#
# Upstream base: github.com/netbirdio/netbird (client/ & client/ui/ — BSD-3-Clause)
# Classic `docker build` AND `docker buildx build --output` compatible.
#
# Usage (via helper script from repo root):
#   ./infra/scripts/build-vpn-client.sh

ARG GO_IMAGE=golang:1.26-trixie
ARG RUNTIME_IMAGE=alpine:3.21

FROM ${GO_IMAGE} AS builder

ARG NETBIRD_CLIENT_TAG=0.84.1
ARG MANGO_DEFAULT_MANAGEMENT_URL=https://admin.mango.local:443
ARG MANGO_DEFAULT_ADMIN_URL=https://portal.mango.local
ARG MANGO_UPDATES_BASE_URL=https://admin.mango.local/downloads
ARG NODE_VERSION=22.14.0
ARG WINTUN_SHA256=07c256185d6ee3652e09fa55c0b673e2624b565e02c4b9091c79ca7d2f24ef51
ARG ENVAR_SHA256=e9aa92de351345ed82795251d838f1ae9041ba35af9d381a5780c7843b01f56a
ARG SHELLEXEC_SHA256=0a55ea25c7330a92cec028eda8afcaf1b1a7092e0dfb77c21c8f654564b4ff9d

ENV GOTOOLCHAIN=auto \
    DEBIAN_FRONTEND=noninteractive \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    MANGO_DEFAULT_MANAGEMENT_URL=${MANGO_DEFAULT_MANAGEMENT_URL} \
    MANGO_DEFAULT_ADMIN_URL=${MANGO_DEFAULT_ADMIN_URL} \
    MANGO_UPDATES_BASE_URL=${MANGO_UPDATES_BASE_URL}

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git xz-utils unzip p7zip-full pkg-config \
      libgtk-4-dev libwebkitgtk-6.0-dev libsoup-3.0-dev \
      gcc-mingw-w64-x86-64 nsis osslsigncode python3 binutils file \
 && rm -rf /var/lib/apt/lists/*

# Deterministic Node.js 22 + pnpm 11.4.0 for Vite / React / Tailwind v4 UI build
RUN curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" -o /tmp/node.tar.xz \
 && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 \
 && rm -f /tmp/node.tar.xz \
 && npm install -g pnpm@11.4.0 \
 && node --version && pnpm --version

WORKDIR /work

# Clone pinned BSD-3-Clause client tag
RUN CLEAN_VER="${NETBIRD_CLIENT_TAG#v}" \
 && git clone --depth 1 --branch "v${CLEAN_VER}" https://github.com/netbirdio/netbird.git /work/src

COPY infra/vpn-client/ /work/mango-client-skin/
COPY theme/ /work/repo-theme/

RUN if [ -d /work/repo-theme/vpn-client ]; then \
      mkdir -p /work/mango-client-skin/brand-override && \
      cp -a /work/repo-theme/vpn-client/. /work/mango-client-skin/brand-override/; \
    fi \
 && chmod +x /work/mango-client-skin/apply-mango-client-skin.sh \
 && bash -n /work/mango-client-skin/apply-mango-client-skin.sh \
 && /work/mango-client-skin/apply-mango-client-skin.sh /work/src

WORKDIR /work/src

# Install exact upstream goversioninfo & matching wails3 CLI
RUN go install github.com/josephspurrier/goversioninfo/cmd/goversioninfo@b66839b \
 && WAILS_VERSION="$(go list -m -f '{{.Version}}' github.com/wailsapp/wails/v3)" \
 && go install "github.com/wailsapp/wails/v3/cmd/wails3@${WAILS_VERSION}"

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

# Generate Windows PE version/manifest/icon resources (.syso)
RUN CLEAN_VER="${NETBIRD_CLIENT_TAG#v}" \
 && IFS='.' read -r V_MAJ V_MIN V_PAT _ <<< "${CLEAN_VER}" \
 && goversioninfo \
      -icon client/ui/build/windows/icon.ico \
      -manifest client/manifest.xml \
      -product-name "MANGO VPN" \
      -copyright "Mango Consultant (Powered by NetBird BSD-3-Clause)" \
      -ver-major "${V_MAJ}" -ver-minor "${V_MIN}" -ver-patch "${V_PAT}" -ver-build 0 \
      -file-version "${CLEAN_VER}.0" -product-version "${CLEAN_VER}.0" \
      -o client/resources_windows_amd64.syso \
 && goversioninfo -64 \
      -icon client/ui/build/windows/icon.ico \
      -manifest client/ui/build/windows/wails.exe.manifest \
      -product-name "MANGO VPN" \
      -copyright "Mango Consultant (Powered by NetBird BSD-3-Clause)" \
      -ver-major "${V_MAJ}" -ver-minor "${V_MIN}" -ver-patch "${V_PAT}" -ver-build 0 \
      -file-version "${CLEAN_VER}.0" -product-version "${CLEAN_VER}.0" \
      -o client/ui/resources_windows_amd64.syso

# Validate Thai/English i18n bundles, generate Wails TypeScript bindings & build React/Tailwind v4 UI
RUN node client/ui/i18n/check-translations.mjs \
 && cd client/ui && wails3 generate bindings -clean=true -ts \
 && cd frontend && pnpm install --frozen-lockfile && pnpm build

# Cross-compile Windows amd64 daemon/CLI (`netbird.exe`) and Wails tray/GUI (`netbird-ui.exe`)
RUN CLEAN_VER="${NETBIRD_CLIENT_TAG#v}" \
 && mkdir -p /work/src/dist/netbird_windows_amd64 \
 && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 \
      go build -tags load_wgnt_from_rsrc \
      -ldflags "-s -w -X github.com/netbirdio/netbird/version.version=${CLEAN_VER} -X main.builtBy=mango-vpn" \
      -o /work/src/dist/netbird_windows_amd64/netbird.exe ./client \
 && cd /work/src/client/ui \
 && CGO_ENABLED=1 CC=x86_64-w64-mingw32-gcc GOOS=windows GOARCH=amd64 \
      go build -tags production \
      -ldflags "-s -w -H windowsgui -X github.com/netbirdio/netbird/version.version=${CLEAN_VER} -X main.builtBy=mango-vpn" \
      -o /work/src/dist/netbird_windows_amd64/netbird-ui.exe .

# Stage Microsoft/WireGuard-signed wintun.dll + NSIS Unicode plugins + WebView2 bootstrapper
RUN mkdir -p /tmp/dl /tmp/nsis_plugins \
 && curl -fsSL "https://pkgs.netbird.io/wintun/wintun-0.14.1.zip" -o /tmp/dl/wintun.zip \
 && echo "${WINTUN_SHA256}  /tmp/dl/wintun.zip" | sha256sum -c - \
 && unzip -q /tmp/dl/wintun.zip -d /tmp/dl/wintun \
 && cp -f /tmp/dl/wintun/wintun/bin/amd64/wintun.dll /work/src/dist/netbird_windows_amd64/wintun.dll \
 && curl -fsSL "https://pkgs.netbird.io/nsis/EnVar_plugin.zip" -o /tmp/dl/envar.zip \
 && echo "${ENVAR_SHA256}  /tmp/dl/envar.zip" | sha256sum -c - \
 && 7z x -y -o/tmp/nsis_plugins /tmp/dl/envar.zip >/dev/null \
 && curl -fsSL "https://pkgs.netbird.io/nsis/ShellExecAsUser_amd64-Unicode.7z" -o /tmp/dl/shellexec.7z \
 && echo "${SHELLEXEC_SHA256}  /tmp/dl/shellexec.7z" | sha256sum -c - \
 && 7z x -y -o/tmp/nsis_plugins /tmp/dl/shellexec.7z >/dev/null \
 && NSIS_X86_DLL="$(find /usr/share/nsis -name 'nsDialogs.dll' | grep -i 'x86-unicode' | head -n 1)" \
 && test -n "${NSIS_X86_DLL}" \
 && NSIS_X86_DIR="$(dirname "${NSIS_X86_DLL}")" \
 && test -d "${NSIS_X86_DIR}" \
 && NSIS_X86_ENVAR="$(find /tmp/nsis_plugins -ipath '*x86-unicode*/EnVar.dll' | head -n 1)" \
 && test -n "${NSIS_X86_ENVAR}" \
 && NSIS_X86_SHELLEXEC="$(find /tmp/nsis_plugins -ipath '*x86-unicode*/ShellExecAsUser.dll' | head -n 1)" \
 && test -n "${NSIS_X86_SHELLEXEC}" \
 && cp -f "${NSIS_X86_ENVAR}" "${NSIS_X86_DIR}/EnVar.dll" \
 && cp -f "${NSIS_X86_SHELLEXEC}" "${NSIS_X86_DIR}/ShellExecAsUser.dll" \
 && test -s "${NSIS_X86_DIR}/EnVar.dll" && test -s "${NSIS_X86_DIR}/ShellExecAsUser.dll" \
 && file "${NSIS_X86_DIR}/EnVar.dll" | grep -q 'PE32 executable' \
 && file "${NSIS_X86_DIR}/ShellExecAsUser.dll" | grep -q 'PE32 executable' \
 && NSIS_AMD64_DLL="$(find /usr/share/nsis -name 'nsDialogs.dll' | grep -i 'amd64-unicode' | head -n 1)" \
 && if [ -n "${NSIS_AMD64_DLL}" ] && [ -d "$(dirname "${NSIS_AMD64_DLL}")" ]; then \
       NSIS_AMD64_DIR="$(dirname "${NSIS_AMD64_DLL}")" \
       && NSIS_AMD64_ENVAR="$(find /tmp/nsis_plugins -ipath '*amd64-unicode*/EnVar.dll' | head -n 1)" \
       && { [ -n "${NSIS_AMD64_ENVAR}" ] || NSIS_AMD64_ENVAR="$(find /tmp/nsis_plugins -iname 'EnVar.dll' | head -n 1)"; } \
       && NSIS_AMD64_SHELLEXEC="$(find /tmp/nsis_plugins -ipath '*amd64-unicode*/ShellExecAsUser.dll' | head -n 1)" \
       && { [ -n "${NSIS_AMD64_SHELLEXEC}" ] || NSIS_AMD64_SHELLEXEC="$(find /tmp/nsis_plugins -iname 'ShellExecAsUser.dll' | head -n 1)"; } \
       && test -n "${NSIS_AMD64_ENVAR}" && test -n "${NSIS_AMD64_SHELLEXEC}" \
       && cp -f "${NSIS_AMD64_ENVAR}" "${NSIS_AMD64_DIR}/EnVar.dll" \
       && cp -f "${NSIS_AMD64_SHELLEXEC}" "${NSIS_AMD64_DIR}/ShellExecAsUser.dll" \
       && test -s "${NSIS_AMD64_DIR}/EnVar.dll" && test -s "${NSIS_AMD64_DIR}/ShellExecAsUser.dll"; \
    fi \
 && ls -la "${NSIS_X86_DIR}/EnVar.dll" "${NSIS_X86_DIR}/ShellExecAsUser.dll" \
 && wails3 generate webview2bootstrapper -dir /work/src/client \
 && rm -rf /tmp/dl /tmp/nsis_plugins

# Build NSIS Windows installer (`mango-vpn-setup.exe`) and verify binary invariants
RUN CLEAN_VER="${NETBIRD_CLIENT_TAG#v}" \
 && APPVER="${CLEAN_VER}.0" makensis -V3 -DARCH=amd64 client/installer.nsis \
 && test -s /work/src/mango-vpn-setup.exe \
 && file /work/src/mango-vpn-setup.exe | grep -qi "PE32" \
 && if grep -aFq "pkgs.netbird.io" /work/src/dist/netbird_windows_amd64/netbird.exe /work/src/dist/netbird_windows_amd64/netbird-ui.exe; then \
      echo "ERROR: unpatched pkgs.netbird.io URL still present in compiled client binaries!" >&2; \
      exit 1; \
    fi \
 && grep -aFq "${MANGO_DEFAULT_MANAGEMENT_URL}" /work/src/dist/netbird_windows_amd64/netbird.exe \
 && grep -aFq "MANGO VPN" /work/src/dist/netbird_windows_amd64/netbird-ui.exe \
 && mkdir -p /artifacts \
 && cp -f /work/src/mango-vpn-setup.exe /artifacts/mango-vpn-setup.exe \
 && cp -f /work/src/mango-vpn-setup.exe /artifacts/netbird-installer.exe \
 && (cd /artifacts && sha256sum mango-vpn-setup.exe netbird-installer.exe > SHA256SUMS.txt) \
 && SHA_HEX="$(awk 'NR==1 {print $1}' /artifacts/SHA256SUMS.txt)" \
 && printf '{\n  "name": "MANGO VPN Client",\n  "version": "%s",\n  "installer": "mango-vpn-setup.exe",\n  "compatibility_installer": "netbird-installer.exe",\n  "sha256": "%s",\n  "management_url": "%s",\n  "admin_url": "%s",\n  "updates_base_url": "%s"\n}\n' \
      "${CLEAN_VER}" "${SHA_HEX}" "${MANGO_DEFAULT_MANAGEMENT_URL}" "${MANGO_DEFAULT_ADMIN_URL}" "${MANGO_UPDATES_BASE_URL}" \
      > /artifacts/version.json

FROM ${RUNTIME_IMAGE}
COPY --from=builder /artifacts/ /artifacts/
COPY --from=builder /artifacts/mango-vpn-setup.exe /mango-vpn-setup.exe
COPY --from=builder /artifacts/version.json /version.json
CMD ["true"]
