# 06 · Appendix: Local Docker Smoke Test

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/06-appendix-local-docker-smoke-test.md)
>
> 🏠 [Tutorial index](README.md) · [05 Troubleshooting](05-troubleshooting-and-reference.md) · **06 Local Docker Smoke Test**

This appendix checks the current local v2 Compose services on one development machine. It is a local smoke test, not a cloud deployment or production-hardening guide. The services are PostgreSQL, Headscale, the MANGO API, and the portal. An official Tailscale client runs on the host or another test device.

## Prerequisites

- Docker Engine/Compose v2 or Docker Desktop is running.
- `npm install`, `npm run build`, and `npm run env:init` have completed.
- `.env` has valid local secrets. `HEADSCALE_API_KEY` must be non-empty for Compose configuration to resolve.

## Start the stack

For the first run, use a temporary non-empty value for `HEADSCALE_API_KEY` in `.env` so Compose can start Headscale. Do not start the API with this placeholder. Start Headscale, then create an API key:

```bash
docker compose up -d postgres headscale
docker compose ps
docker exec mango-headscale headscale apikeys create
```

Store the generated key in `.env` as `HEADSCALE_API_KEY`. Then start the application services:

```bash
docker compose up -d --build
docker compose ps
```

Confirm PostgreSQL and Headscale are healthy and the API and portal are running. Check service logs if a health check or startup fails:

```bash
docker compose logs --tail=100 postgres headscale api portal
```

Do not share logs that contain credentials or enrollment keys.

## Seed and sign in

Apply the database migrations and seed an Admin. These commands run from the repository root and use the local `DATABASE_URL` in `.env`:

```bash
npm run db:generate
npm run db:migrate
```

Set `SEED_ADMIN_USERNAME` and a private `SEED_ADMIN_PASSWORD` only for the seed command as shown in [chapter 01](01-track-a-local-dev.md#step-2-migrate-and-seed-the-mango-database), then clear the password variable. Open the portal at `http://localhost:3000`, sign in, and complete TOTP enrollment.

## Optional: enroll an official client

Install the official Tailscale client on a test device. From **Connect with Tailscale**, generate a short-lived Pre-Auth Key and run the displayed enrollment command on that device. For this same-machine smoke test, `HEADSCALE_PUBLIC_URL` must resolve to an address reachable by the client, normally `http://localhost:8080`. A remote device cannot use the server’s `localhost` URL.

Confirm the client is connected and appears as a Node in the portal. This proves enrollment and control-plane visibility, not access to an arbitrary private network. Network tests also require a matching ACL Policy, a reachable destination, and—when targeting a private LAN—an advertised and approved Subnet Router route.

## Optional: start the test targets

The test-target stack adds a Subnet Router and three simulated destinations on `mango-net`. Create a single-use Pre-Auth Key tagged `tag:router` and set it as `TAILSCALE_ROUTER_AUTHKEY` in `.env`:

```bash
docker exec mango-headscale headscale users create test-router
docker exec mango-headscale headscale preauthkeys create --user test-router --tags tag:router --expiration 1h
npm run docker:test-targets:up
```

The router advertises `10.99.0.0/24`, `10.20.0.0/16`, and `10.30.0.0/24`. Approve those routes before you test them. Then enroll an official client and run the probe matrix in [chapter 04, Mission 5](04-testing-playbook.md#mission-5-verify-allowed-and-denied-access). Expect `10.99.0.10` to answer only for Admin, `10.20.0.10` for Admin and Staff, and `10.30.0.10` for all roles.

## Stop the stack

```bash
docker compose down
```

Named PostgreSQL and Headscale volumes remain. Do not add `-v` unless you intend to remove their stored state. See [chapter 05](05-troubleshooting-and-reference.md#clean-shutdown) for the full shutdown checklist.
