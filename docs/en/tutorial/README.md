# MANGO VPN v2 Tutorial Handbook

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/README.md)

This handbook introduces MANGO VPN v2, a role-based remote-access system built on the **Headscale Control Plane** and official **Tailscale clients**. Follow chapters 00 and 01 for a local development setup, then use chapter 04 to enroll test Nodes for all three roles.

> **Scope and safety:** This handbook is for local development and demonstration. It is not a production hardening guide. Keep `.env`, API keys, passwords, and Pre-Auth Keys private. Never commit them.

## Choose a path

| Path | Use it for | What it covers |
|---|---|---|
| **Local development** ([chapter 01](01-track-a-local-dev.md)) | Building and exercising the portal and API on one development machine. | PostgreSQL, Headscale, MANGO API, the portal, TOTP, role-based Pre-Auth Keys, and enrollment with official Tailscale clients. |
| **Single-VM cloud deployment** ([chapter 03](03-track-c-cloud-deployment.md)) | Planning a remotely reachable deployment on one Linux VM. | Network and TLS design, service boundaries, and the current readiness limitation in the checked-in deployment files. |

> **Deployment readiness:** `deploy/cloud-vm/docker-compose.cloud.yml` does not yet describe the v2 Headscale stack. Chapter 03 is a deployment plan and readiness check, not a command-by-command deployment recipe. Do not launch that Compose file as a v2 deployment until it is updated and verified.

Older GNS3 material is archived at `archive/v1-gns3/`; it is not an active tutorial track.

## Chapters

| # | Chapter | Contents |
|---|---|---|
| 00 | [Overview & Setup](00-overview-and-setup.md) | Architecture, connection lifecycle, prerequisites, and secret setup. |
| 01 | [Local Development](01-track-a-local-dev.md) | Start local services, seed an Admin, and launch the API and portal. |
| 03 | [Single-VM Cloud Deployment](03-track-c-cloud-deployment.md) | Intended cloud architecture, security boundaries, and deployment readiness. |
| 04 | [Testing Playbook](04-testing-playbook.md) | TOTP, Admin governance, and enrollment/testing for ADMIN, STAFF, and CUSTOMER Nodes. |
| 05 | [Troubleshooting & Reference](05-troubleshooting-and-reference.md) | Common failures, environment settings, and clean shutdown. |
| 06 | [Appendix: Local Docker Smoke Test](06-appendix-local-docker-smoke-test.md) | A local Compose-based service smoke test and optional client enrollment. |

**Suggested order:** 00 → 01 → 04. Consult 05 when a result differs from the expected behavior.
