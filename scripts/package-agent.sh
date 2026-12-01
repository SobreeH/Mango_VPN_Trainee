#!/usr/bin/env bash
# Build the Windows MANGO VPN Agent installer.
# Usage: scripts/package-agent.sh [--version X.Y.Z] [--out DIR]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AGENT_DIR="$ROOT/Sobree/agent-windows"
PKG_DIR="$AGENT_DIR/packaging"
NSIS_IMAGE="debian:bookworm-slim"
VERSION=""
OUT_DIR="dist/agent-packages"

usage() { sed -n '2,3p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }
die() { echo "error: $*" >&2; exit 1; }
while [[ $# -gt 0 ]]; do
  case "$1" in
    --version) [[ $# -ge 2 ]] || die "--version needs a value"; VERSION="$2"; shift 2 ;;
    --version=*) VERSION="${1#--version=}"; shift ;;
    --out) [[ $# -ge 2 ]] || die "--out needs a value"; OUT_DIR="$2"; shift 2 ;;
    --out=*) OUT_DIR="${1#--out=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done
if [[ -z "$VERSION" ]]; then VERSION="$(sed -n 's/^var defaultVersion = "\(.*\)"$/\1/p' "$AGENT_DIR/main.go" | head -n 1)"; VERSION="${VERSION:-2.0.0}"; fi
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "version must be X.Y.Z (got '$VERSION')"
case "$OUT_DIR" in /*) ;; *) OUT_DIR="$ROOT/$OUT_DIR" ;; esac
mkdir -p "$OUT_DIR"; OUT_DIR="$(cd "$OUT_DIR" && pwd)"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/mango-agent-stage.XXXXXX")"; trap 'rm -rf "$STAGE"' EXIT
LDFLAGS="-s -w -X main.defaultVersion=${VERSION}"
echo "==> MANGO VPN Agent ${VERSION} -> ${OUT_DIR}"
mkdir -p "$STAGE/windows"
(cd "$AGENT_DIR" && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "$LDFLAGS" -o "$STAGE/windows/mango-agent.exe" .)
(cd "$AGENT_DIR" && CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "$LDFLAGS -H=windowsgui" -o "$STAGE/windows/mango-agent-tray.exe" ./cmd/mango-agent-tray)
EXE_NAME="mango-agent-setup-${VERSION}.exe"; NSI="$PKG_DIR/windows/mango-agent.nsi"
if command -v makensis >/dev/null 2>&1; then
  makensis -V2 -DVERSION="$VERSION" -DAGENT_WINDOWS_BIN="$STAGE/windows/mango-agent.exe" -DAGENT_TRAY_BIN="$STAGE/windows/mango-agent-tray.exe" -DOUT_FILE="$OUT_DIR/$EXE_NAME" "$NSI"
elif command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  uid="$(id -u)"; gid="$(id -g)"
  docker run --rm -v "$PKG_DIR:/pkg:ro" -v "$STAGE:/stage:ro" -v "$OUT_DIR:/out" "$NSIS_IMAGE" sh -c "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nsis >/dev/null && makensis -V2 -DVERSION=$VERSION -DAGENT_WINDOWS_BIN=/stage/windows/mango-agent.exe -DAGENT_TRAY_BIN=/stage/windows/mango-agent-tray.exe -DOUT_FILE=/out/$EXE_NAME /pkg/windows/mango-agent.nsi && chown $uid:$gid /out/$EXE_NAME"
else
  die "cannot build the Windows installer: install makensis or start Docker"
fi
[[ -f "$OUT_DIR/$EXE_NAME" ]] || die "makensis did not produce $EXE_NAME"
(cd "$OUT_DIR" && sha256sum "$EXE_NAME" > SHA256SUMS.txt)
echo "==> Done:"; ls -la "$OUT_DIR"
