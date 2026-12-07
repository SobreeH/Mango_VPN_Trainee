# Archived: MANGO VPN v1 GNS3 Mock-Cloud Lab

> **Status: Archived / Legacy (v1)**
>
> These files belong to the retired **MANGO VPN v1** architecture (custom Go `Sobree/vpn-daemon` gateway, `Sobree/agent-windows` endpoint agent, and manual WireGuard `.conf` / `nftables` enforcement).
>
> MANGO VPN v2 replaced that stack with the **Headscale Control Plane** and official **Tailscale** clients (see [ADR 0002](../../docs/adr/0002-headscale-control-plane.md)).
>
> Kept here for historical reference only. Do not use these files to deploy MANGO VPN v2; use the root `docker-compose.yml`, `docker-compose.test-targets.yml`, or `deploy/cloud-vm/` instead.

## Contents

- `deploy-gns3/` — Original GNS3 lab provisioning scripts, MikroTik router configs, and v1 `docker-compose.gns3.yml`
- `docs-en-gns3.md` / `docs-th-gns3.md` — Original English and Thai GNS3 deployment references
- `docs-en-02-track-b-gns3-mock-cloud.md` / `docs-th-02-track-b-gns3-mock-cloud.md` — Original Track B GNS3 tutorial chapters
