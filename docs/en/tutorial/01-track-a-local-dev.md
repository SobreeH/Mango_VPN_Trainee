# 01 · Local Development

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/01-track-a-local-dev.md)
>
> 🏠 [Tutorial index](README.md) · [00 Overview](00-overview-and-setup.md) · **01 Local Development** · [03 Cloud Deployment](03-track-c-cloud-deployment.md) · [04 Testing](04-testing-playbook.md) · [05 Reference](05-troubleshooting-and-reference.md) · [06 Docker Smoke Test](06-appendix-local-docker-smoke-test.md)

This chapter runs PostgreSQL and Headscale in Docker and the MANGO API and portal from the repository. It prepares a local development environment; use [chapter 04](04-testing-playbook.md) to create Users for all three roles and enroll official Tailscale clients.

## Prerequisites

Complete [chapter 00](00-overview-and-setup.md): install Node.js/npm and Docker Compose, build the workspaces, and run `npm run env:init`. Keep `.env` private.

## Step 1: Start PostgreSQL and Headscale

The Compose file includes a required API key setting. Before the first Headscale start, temporarily set a non-empty placeholder for `HEADSCALE_API_KEY` in `.env`; do not use this placeholder to run the API. Start only the infrastructure services:

```bash
docker compose up -d postgres headscale
docker compose ps
```

Wait for `postgres` and `headscale` to be running/healthy. Create a Headscale API key inside the Headscale container:

```bash
docker exec mango-headscale headscale apikeys create
```

Copy the generated value directly into `.env` as `HEADSCALE_API_KEY`, replacing the temporary placeholder. Do not publish the command output. For the local machine, `HEADSCALE_URL` should be `http://127.0.0.1:8080` and `HEADSCALE_PUBLIC_URL` should be `http://localhost:8080`.

> When starting the full Compose stack, Compose reads `.env` from the repository root. The API container uses the internal service URL for its Headscale API calls; the public URL is what the portal gives to a Tailscale client.

## Step 2: Migrate and seed the MANGO database

Generate the Prisma client, apply the checked-in migrations, and seed the first Admin. Choose a private password of at least 12 characters. Set it only for the seed command, and clear it afterwards.

**PowerShell:**

```powershell
npm run db:generate
npm run db:migrate
$env:SEED_ADMIN_USERNAME="admin"
$env:SEED_ADMIN_PASSWORD="<your-private-password>"
npm run db:seed
Remove-Item Env:SEED_ADMIN_PASSWORD
```

**Bash:**

```bash
npm run db:generate
npm run db:migrate
export SEED_ADMIN_USERNAME="admin"
export SEED_ADMIN_PASSWORD="<your-private-password>"
npm run db:seed
unset SEED_ADMIN_PASSWORD
```

The seed creates the roles `ADMIN`, `STAFF`, and `CUSTOMER` and the initial Admin account. If Prisma cannot connect, confirm PostgreSQL is running and that `DATABASE_URL` points to the local published port.

## Step 3: Start the API and portal

Open separate terminals at the repository root and run:

```bash
npm run dev:api
```

```bash
npm run dev:portal:all
```

The API listens on port `4000`. The development portal launcher starts Admin, Staff, and Customer portal instances on ports `3000`, `3001`, and `3002`. Keep both terminals open. Use the Admin portal URL printed by the launcher, normally `http://localhost:3000`.

If the API does not start, check its reported configuration error, the database connection, and the Headscale API key. Do not work around startup checks by adding fake data or mock success responses.

## Step 4: Configure and verify the ACL Policy

Sign in as `admin`, complete TOTP enrollment, and open **Policies**. Load or adapt the **Zero-Trust Role Baseline** template, validate its HuJSON, then save it. The portal reads and updates the active policy in Headscale; a template is not active until it is saved successfully.

The policy must include the role tags used by MANGO (`tag:admin`, `tag:staff`, `tag:customer`) and explicit access rules for the destinations you intend to test. For private networks, also configure a **Subnet Router** Node to advertise the relevant routes and approve those routes in the Admin interface. Do not assume that a policy alone makes an internal network reachable.

## Step 5: Enroll a test Node

Install the official Tailscale client on a test device. In the portal, open **Connect with Tailscale** and generate a short-lived, single-use Pre-Auth Key. The API assigns its Role Tag from the signed-in User’s role and displays a `tailscale up` command. Run that command on the device, following the Tailscale client’s platform-specific elevation prompts.

The enrollment command contains a credential. Do not save it in shell history, screenshots, or shared logs. The device should appear as a Node in **My Connected Nodes** and the Admin **Nodes** view. For tests across all roles, repeat with separate test Users and preferably separate test devices; details are in chapter 04.

## Expected local services

| Service | Local address / access |
|---|---|
| Portal instances | `http://localhost:3000`, `:3001`, `:3002` |
| MANGO API | `http://localhost:4000` |
| PostgreSQL | Host port configured by `POSTGRES_PORT` (default `15432`) |
| Headscale | `http://localhost:8080` for local clients; API key access is server-side only |

## Stop the local environment

Stop the foreground API and portal processes with **Ctrl+C**. Then stop the containers while keeping named data volumes:

```bash
docker compose down
```

Do not add `-v` unless you intentionally want to delete the local PostgreSQL and Headscale data. See [chapter 05](05-troubleshooting-and-reference.md#clean-shutdown) for additional guidance.

---

**Next:** [04 Testing Playbook](04-testing-playbook.md) →
