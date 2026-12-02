#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOCAL="$ROOT/deploy/gns3/.local"
[[ $# -ge 1 && $# -le 2 ]] || { echo "Usage: $0 <on|off|status> [ssh-host]" >&2; exit 2; }
ACTION="$1"; HOST="${2:-${HOST:-203.0.113.10}}"
[[ "$ACTION" == on || "$ACTION" == off || "$ACTION" == status ]] || { echo "action must be on, off, or status" >&2; exit 2; }
[[ -f "$LOCAL/lab_ed25519" ]] || { echo "Missing $LOCAL/lab_ed25519; run build-control-seed.sh first" >&2; exit 1; }
ssh -i "$LOCAL/lab_ed25519" -o StrictHostKeyChecking=accept-new "lab@$HOST" sudo /usr/local/bin/mango-vpc-internet.sh "$ACTION"
