#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOCAL="$ROOT/deploy/gns3/.local"
KEY="$LOCAL/lab_ed25519"

usage() {
  echo "Usage: $0 <b1|b2> [ssh-host]" >&2
  exit 2
}

[[ $# -ge 1 && $# -le 2 ]] || usage
LAB="$1"
[[ "$LAB" == b1 || "$LAB" == b2 ]] || usage
[[ -f "$KEY" ]] || { echo "Missing $KEY; run build-control-seed.sh first" >&2; exit 1; }

HOST="${2:-}"
if [[ "$LAB" == b1 ]]; then
  HOST="${HOST:-203.0.113.10}"
else
  if [[ -z "$HOST" && -r /var/lib/libvirt/dnsmasq/virbr0.status ]]; then
    HOST="$(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(next((x.get("ip-address","") for x in reversed(d) if x.get("ip-address")), ""))' /var/lib/libvirt/dnsmasq/virbr0.status 2>/dev/null || true)"
  fi
  if [[ -z "$HOST" ]]; then
    HOST="$(ip neigh show dev virbr0 2>/dev/null | awk '$1 ~ /^192\.168\.122\./ && $NF != "FAILED" && $NF != "INCOMPLETE" {print $1; exit}')"
  fi
  [[ -n "$HOST" ]] || { echo "Could not discover ec2-wg-gateway virbr0 address; pass [ssh-host]" >&2; exit 1; }
fi

ssh_cmd=(ssh -i "$KEY" -o StrictHostKeyChecking=accept-new "lab@${HOST}")
scp_cmd=(scp -i "$KEY" -o StrictHostKeyChecking=accept-new)

if [[ "$LAB" == b1 ]]; then
  [[ -f "$LOCAL/b1.env" ]] || { echo "Missing $LOCAL/b1.env; run provision-gns3-lab.py --lab b1 first" >&2; exit 1; }
  [[ -f "$LOCAL/lab-server.crt" && -f "$LOCAL/lab-server.key" ]] || { echo "Missing lab certs; run build-lab-assets.sh first" >&2; exit 1; }
  rsync -az --delete \
    --exclude node_modules \
    --exclude .git \
    --exclude deploy/gns3/.local \
    -e "ssh -i $KEY -o StrictHostKeyChecking=accept-new" \
    "$ROOT/" "lab@${HOST}:~/Mango_VPN_Trainee/"
  "${scp_cmd[@]}" "$LOCAL/b1.env" "lab@${HOST}:~/Mango_VPN_Trainee/.env"
  "${ssh_cmd[@]}" "mkdir -p ~/Mango_VPN_Trainee/deploy/gns3/.local/lab-setup && chmod 700 ~/Mango_VPN_Trainee/deploy/gns3/.local"
  "${scp_cmd[@]}" "$LOCAL/lab-server.crt" "$LOCAL/lab-server.key" "lab@${HOST}:~/Mango_VPN_Trainee/deploy/gns3/.local/"
  rsync -az --delete -e "ssh -i $KEY -o StrictHostKeyChecking=accept-new" "$LOCAL/lab-setup/" "lab@${HOST}:~/Mango_VPN_Trainee/deploy/gns3/.local/lab-setup/"
  "${ssh_cmd[@]}" 'cd ~/Mango_VPN_Trainee && docker compose -f deploy/gns3/docker-compose.gns3.yml --env-file .env up -d --build && until docker inspect -f "{{.State.Health.Status}}" mango-b1-api 2>/dev/null | grep -q healthy; do sleep 3; done && docker exec mango-b1-api node Rain/admin/dist/seed.js && docker exec mango-b1-api node Rain/admin/dist/seed-test-targets.js'
else
  [[ -f "$LOCAL/b2-gateway.env" ]] || { echo "Missing $LOCAL/b2-gateway.env; run provision-gns3-lab.py --lab b2 first" >&2; exit 1; }
  "${scp_cmd[@]}" "$LOCAL/b2-gateway.env" "lab@${HOST}:/tmp/b2-gateway.env"
  "${ssh_cmd[@]}" 'sudo mkdir -p /opt/mango-gateway && sudo install -m 600 /tmp/b2-gateway.env /opt/mango-gateway/.env && rm -f /tmp/b2-gateway.env'
  docker save mango-gns3-gateway:local | "${ssh_cmd[@]}" 'sudo docker load'
  "${ssh_cmd[@]}" 'sudo docker compose -f /opt/mango-gateway/docker-compose.yml up -d && until curl -fsS http://10.50.1.20:50051/health >/dev/null; do sleep 3; done'
  echo "Lab 2 gateway is healthy. ecs-api seeds automatically when its GNS3 node starts with SEED_ON_BOOT=true."
fi
