#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOCAL="$ROOT/deploy/gns3/.local"
KEY="$LOCAL/lab_ed25519"

usage() {
  echo "Usage: $0 [ssh-host]" >&2
  exit 2
}

[[ $# -le 1 ]] || usage
[[ -f "$KEY" ]] || { echo "Missing $KEY; run build-control-seed.sh first" >&2; exit 1; }

HOST="${1:-203.0.113.10}"

ssh_cmd=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "lab@${HOST}")
scp_cmd=(scp -i "$KEY" -o StrictHostKeyChecking=accept-new)

[[ -f "$LOCAL/lab.env" ]] || { echo "Missing $LOCAL/lab.env; run provision-gns3-lab.py first" >&2; exit 1; }
[[ -f "$LOCAL/lab-server.crt" && -f "$LOCAL/lab-server.key" ]] || { echo "Missing lab certs; run build-lab-assets.sh first" >&2; exit 1; }
rsync -az --delete \
  --exclude node_modules \
  --exclude .git \
  --exclude deploy/gns3/.local \
  -e "ssh -i $KEY -o StrictHostKeyChecking=accept-new" \
  "$ROOT/" "lab@${HOST}:~/Mango_VPN_Trainee/"
"${scp_cmd[@]}" "$LOCAL/lab.env" "lab@${HOST}:~/Mango_VPN_Trainee/.env"
"${ssh_cmd[@]}" "mkdir -p ~/Mango_VPN_Trainee/deploy/gns3/.local/lab-setup && chmod 700 ~/Mango_VPN_Trainee/deploy/gns3/.local"
"${scp_cmd[@]}" "$LOCAL/lab-server.crt" "$LOCAL/lab-server.key" "lab@${HOST}:~/Mango_VPN_Trainee/deploy/gns3/.local/"
rsync -az --delete -e "ssh -i $KEY -o StrictHostKeyChecking=accept-new" "$LOCAL/lab-setup/" "lab@${HOST}:~/Mango_VPN_Trainee/deploy/gns3/.local/lab-setup/"
"${ssh_cmd[@]}" 'cd ~/Mango_VPN_Trainee && docker compose -f deploy/gns3/docker-compose.gns3.yml --env-file .env up -d --build && until docker inspect -f "{{.State.Health.Status}}" mango-gns3-api 2>/dev/null | grep -q healthy; do sleep 3; done && docker exec mango-gns3-api node Rain/admin/dist/seed.js && docker exec mango-gns3-api node Rain/admin/dist/seed-test-targets.js'
