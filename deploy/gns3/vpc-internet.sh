#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOCAL="$ROOT/deploy/gns3/.local"
[[ $# -ge 2 && $# -le 3 ]] || { echo "Usage: $0 <b1|b2> <on|off|status> [b1-ssh-host]" >&2; exit 2; }
LAB="$1"; ACTION="$2"; HOST="${3:-${HOST:-203.0.113.10}}"
[[ "$LAB" == b1 || "$LAB" == b2 ]] || { echo "lab must be b1 or b2" >&2; exit 2; }
[[ "$ACTION" == on || "$ACTION" == off || "$ACTION" == status ]] || { echo "action must be on, off, or status" >&2; exit 2; }
if [[ "$LAB" == b1 ]]; then
  [[ -f "$LOCAL/lab_ed25519" ]] || { echo "Missing $LOCAL/lab_ed25519; run build-control-seed.sh first" >&2; exit 1; }
  ssh -i "$LOCAL/lab_ed25519" -o StrictHostKeyChecking=accept-new "lab@$HOST" sudo /usr/local/bin/mango-vpc-internet.sh "$ACTION"
else
  python3 "$ROOT/deploy/gns3/provision-gns3-lab.py" --lab b2 --vpc-internet "$ACTION"
fi
