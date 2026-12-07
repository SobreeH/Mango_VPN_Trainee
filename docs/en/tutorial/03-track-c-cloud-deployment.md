# 03 · Single-VM Cloud Deployment

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/03-track-c-cloud-deployment.md)
>
> 🏠 [Tutorial index](README.md) · [00 Overview](00-overview-and-setup.md) · [01 Local Development](01-track-a-local-dev.md) · **03 Cloud Deployment** · [04 Testing](04-testing-playbook.md) · [05 Reference](05-troubleshooting-and-reference.md) · [06 Docker Smoke Test](06-appendix-local-docker-smoke-test.md)

This chapter describes the intended single-Linux-VM deployment boundary for MANGO VPN v2. It is **not currently an executable deployment recipe**: the checked-in `deploy/cloud-vm/docker-compose.cloud.yml` still defines legacy services and does not include Headscale. The cloud `.env` example also contains settings for the retired deployment. Do not launch that file as a v2 system or expose it to the Internet.

> **Readiness gate:** Before deployment, the cloud Compose stack, environment template, reverse-proxy configuration, health checks, and persistent storage must be updated for the v2 services and then reviewed and tested. This documentation-only change does not make those files deployment-ready.

## Intended service layout

The planned single-VM stack is:

| Service | Responsibility | Network exposure |
|---|---|---|
| PostgreSQL | MANGO identities, sessions, roles, and audit data. | Private container network only. |
| Headscale | Tailnet coordination, Node/route state, and active HuJSON ACL Policy. | Reachable by enrolled Tailscale clients at the configured public login-server URL; management API remains private to the MANGO API. |
| MANGO API | Authentication, TOTP, role checks, audit, and Headscale REST API integration. | Public only through the HTTPS reverse proxy. |
| Portal | User and Admin interface. | Public only through the HTTPS reverse proxy. |
| HTTPS reverse proxy | TLS termination and routing to the portal, API, and Headscale client endpoint. | TCP 80/443 as required for certificate issuance and HTTPS. |

A **Subnet Router** is a separate or designated Tailscale Node when users must reach private corporate ranges. It advertises only approved routes; Headscale’s ACL Policy and route approval determine access.

## Plan the deployment

### 1. Provision a small Linux VM

Choose a supported Linux image and size with enough memory for PostgreSQL, Headscale, the API, the portal, and the reverse proxy. Reserve a stable public IP or DNS name. Restrict SSH to an administrative source address or use the provider’s managed session service. Enable encrypted storage, backups, host updates, and monitoring.

### 2. Plan public names and TLS

Choose a stable public HTTPS origin for the portal/API and a reachable Headscale login-server URL. Configure DNS and TLS before enrolling remote clients. Set `HEADSCALE_PUBLIC_URL` to the URL clients will actually use, and configure Headscale’s public `server_url` consistently behind the reverse proxy. Localhost addresses are not valid public URLs.

### 3. Restrict inbound network access

Allow only the ports needed for administration, HTTPS, and the Headscale client/control-plane traffic required by the chosen configuration. Do not publish PostgreSQL or the MANGO API’s internal listener directly. Do not expose the Headscale administrative API key. Verify the exact Headscale client connectivity requirements for the pinned deployment version before writing firewall rules; do not copy port numbers from the retired stack.

### 4. Prepare secrets and persistent state

Use a protected deployment secret source for PostgreSQL credentials, independent JWT and refresh secrets, the TOTP encryption key, and the Headscale API key. Keep the Headscale database/state and PostgreSQL data on persistent storage with tested backups. Do not place secrets in a committed file, cloud-init output, container image, or browser bundle.

### 5. Update and verify deployment files before launch

The deployment implementation must:

- run PostgreSQL and Headscale with persistent volumes and health checks;
- configure the API to reach Headscale over a private service network, using a server-side API key;
- configure the public Headscale URL, TLS reverse proxy, and portal/API origins consistently;
- apply Prisma migrations, provision the initial Admin, and install an explicit HuJSON ACL Policy;
- support backups, restart behavior, logs, and safe upgrades;
- avoid publishing database or management ports to the public interface.

Before launch, inspect the rendered Compose model and confirm it contains the v2 services, no retired service definitions, and no unintended public ports. Then test sign-in/TOTP, Admin actions, Pre-Auth Key issuance, client enrollment, policy enforcement, route approval, backup/restore, and shutdown in a non-production environment.

## Current limitation and safe next step

The current checked-in cloud Compose definition does not meet the readiness gate above. In particular, it is not the v2 stack described in the service table. Do not copy the old cloud commands or environment template from prior versions. Use [local development](01-track-a-local-dev.md) for a runnable v2 tutorial, and treat cloud deployment as blocked until the deployment files are updated and independently verified.

---

**Next:** [04 Testing Playbook](04-testing-playbook.md) →
