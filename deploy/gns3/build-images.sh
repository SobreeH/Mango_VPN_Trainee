#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
if [[ ! -f deploy/gns3/.local/lab-server.crt || ! -f deploy/gns3/.local/lab-setup/mango-agent-linux-amd64 ]]; then
  ./deploy/gns3/build-lab-assets.sh
fi
docker build -t mango-gns3-gateway:local -f Sobree/vpn-daemon/Dockerfile .
docker build -t mango-gns3-api:local -f Sobree/api/Dockerfile .
docker build --build-arg VITE_API_URL=https://vpn.mango.lab --build-arg VITE_AGENT_URL=http://127.0.0.1:47821 -t mango-gns3-portal:local -f Rain/portal/Dockerfile .
docker build -t mango-gns3-router:local -f deploy/gns3/images/router/Dockerfile .
docker build -t mango-gns3-target:local -f deploy/gns3/images/target/Dockerfile .
docker build -t mango-gns3-alb-caddy:local -f deploy/gns3/images/alb-caddy/Dockerfile .
docker build -t mango-gns3-ecs-api:local -f deploy/gns3/images/ecs-api/Dockerfile .
docker build -t mango-gns3-ecs-portal:local -f deploy/gns3/images/ecs-portal/Dockerfile .
docker build -t mango-gns3-rds-postgres:local -f deploy/gns3/images/rds-postgres/Dockerfile .
