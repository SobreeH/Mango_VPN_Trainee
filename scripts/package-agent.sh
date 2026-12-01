#!/usr/bin/env bash
# Builds the MANGO VPN Agent packages:
#   - mango-vpn-agent_<ver>_amd64.deb and mango-vpn-agent-<ver>-1.x86_64.rpm (nfpm, Linux)
#   - mango-agent-setup-<ver>.exe (NSIS, Windows)
# Writes SHA256SUMS.txt next to the packages.
#
# Usage: scripts/package-agent.sh [--version X.Y.Z] [--out DIR] [--skip-windows] [--skip-linux]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AGENT_DIR="$ROOT/Sobree/agent-windows"
PKG_DIR="$AGENT_DIR/packaging"
NFPM_VERSION="v2.41.1"
NFPM_PKG="github.com/goreleaser/nfpm/v2/cmd/nfpm@${NFPM_VERSION}"
NSIS_IMAGE="debian:bookworm-slim"

VERSION=""
OUT_DIR="dist/agent-packages"
SKIP_WINDOWS=0
SKIP_LINUX=0

usage() {
  sed -n '2,8p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

die() {
  echo "error: $*" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version) [[ $# -ge 2 ]] || die "--version needs a value"; VERSION="$2"; shift 2 ;;
    --version=*) VERSION="${1#--version=}"; shift ;;
    --out) [[ $# -ge 2 ]] || die "--out needs a value"; OUT_DIR="$2"; shift 2 ;;
    --out=*) OUT_DIR="${1#--out=}"; shift ;;
    --skip-windows) SKIP_WINDOWS=1; shift ;;
    --skip-linux) SKIP_LINUX=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done

if [[ -z "$VERSION" ]]; then
  VERSION="$(sed -n 's/^var defaultVersion = "\(.*\)"$/\1/p' "$AGENT_DIR/main.go" | head -n 1)"
  VERSION="${VERSION:-2.0.0}"
fi
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "version must be X.Y.Z (got '$VERSION')"
[[ $SKIP_WINDOWS -eq 1 && $SKIP_LINUX -eq 1 ]] && die "--skip-windows and --skip-linux leave nothing to build"

case "$OUT_DIR" in
  /*) ;;
  *) OUT_DIR="$ROOT/$OUT_DIR" ;;
esac
mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/mango-agent-stage.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

LDFLAGS="-s -w -X main.defaultVersion=${VERSION}"
BUILT=()

build_agent() {
  local goos="$1" out="$2"
  (cd "$AGENT_DIR" && CGO_ENABLED=0 GOOS="$goos" GOARCH=amd64 \
    go build -trimpath -ldflags "$LDFLAGS" -o "$out" .)
}

run_nfpm() {
  if command -v nfpm >/dev/null 2>&1; then
    nfpm "$@"
  else
    go run "$NFPM_PKG" "$@"
  fi
}

echo "==> MANGO VPN Agent packages ${VERSION} -> ${OUT_DIR}"

if [[ $SKIP_LINUX -eq 0 ]]; then
  echo "==> Cross-compiling linux/amd64"
  mkdir -p "$STAGE/linux"
  build_agent linux "$STAGE/linux/mango-agent"

  echo "==> Building .deb and .rpm with nfpm"
  export VERSION AGENT_LINUX_BIN="$STAGE/linux/mango-agent"
  for packager in deb rpm; do
    (cd "$ROOT" && run_nfpm package --packager "$packager" \
      --config "$PKG_DIR/linux/nfpm.yaml" --target "$OUT_DIR/")
  done
  shopt -s nullglob
  for f in "$OUT_DIR"/mango-vpn-agent_"${VERSION}"_amd64.deb "$OUT_DIR"/mango-vpn-agent-"${VERSION}"-*.x86_64.rpm; do
    BUILT+=("$(basename "$f")")
  done
  shopt -u nullglob
  [[ ${#BUILT[@]} -eq 2 ]] || die "nfpm did not produce both the .deb and .rpm packages"
fi

if [[ $SKIP_WINDOWS -eq 0 ]]; then
  echo "==> Cross-compiling windows/amd64"
  mkdir -p "$STAGE/windows"
  build_agent windows "$STAGE/windows/mango-agent.exe"

  EXE_NAME="mango-agent-setup-${VERSION}.exe"
  NSI="$PKG_DIR/windows/mango-agent.nsi"

  if command -v makensis >/dev/null 2>&1; then
    echo "==> Building ${EXE_NAME} with local makensis"
    makensis -V2 \
      -DVERSION="$VERSION" \
      -DAGENT_WINDOWS_BIN="$STAGE/windows/mango-agent.exe" \
      -DOUT_FILE="$OUT_DIR/$EXE_NAME" \
      "$NSI"
  elif command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    echo "==> Building ${EXE_NAME} inside ${NSIS_IMAGE} (docker)"
    uid="$(id -u)"
    gid="$(id -g)"
    docker run --rm \
      -v "$PKG_DIR:/pkg:ro" \
      -v "$STAGE:/stage:ro" \
      -v "$OUT_DIR:/out" \
      "$NSIS_IMAGE" \
      sh -c "apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nsis >/dev/null && \
        makensis -V2 -DVERSION=$VERSION -DAGENT_WINDOWS_BIN=/stage/windows/mango-agent.exe \
          -DOUT_FILE=/out/$EXE_NAME /pkg/windows/mango-agent.nsi && \
        chown $uid:$gid /out/$EXE_NAME"
  else
    die "cannot build the Windows installer: install makensis (apt-get install nsis) or start Docker, or pass --skip-windows"
  fi
  [[ -f "$OUT_DIR/$EXE_NAME" ]] || die "makensis did not produce $EXE_NAME"
  BUILT+=("$EXE_NAME")
fi

(
  cd "$OUT_DIR"
  rm -f SHA256SUMS.txt
  sha256sum "${BUILT[@]}" > SHA256SUMS.txt
)

echo "==> Done:"
ls -la "$OUT_DIR"
