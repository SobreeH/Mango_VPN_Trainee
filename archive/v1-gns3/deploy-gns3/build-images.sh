#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
./deploy/gns3/build-lab-assets.sh
docker build -t mango-gns3-target:local -f deploy/gns3/images/target/Dockerfile .
