# 05 · Troubleshooting, Environment Reference & Clean Shutdown

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](../../th/tutorial/05-troubleshooting-and-reference.md)
>
> 🏠 [Tutorial index](README.md) · [00 Overview](00-overview-and-setup.md) · [01 Local Development](01-track-a-local-dev.md) · [03 Cloud Deployment](03-track-c-cloud-deployment.md) · [04 Testing](04-testing-playbook.md) · **05 Reference** · [06 Docker Smoke Test](06-appendix-local-docker-smoke-test.md)

Use this chapter when a result differs from the expected behavior in the local tutorial. The cloud deployment is currently blocked by the v2 readiness issue in [chapter 03](03-track-c-cloud-deployment.md); do not troubleshoot it by applying legacy cloud settings.

## Troubleshooting

| Symptom | Likely area to check | What to do |
|---|---|---|
| API fails with a missing or invalid configuration error | `.env` is absent, a required secret is empty, or a value has the wrong format. | Read the exact startup error. Confirm `JWT_SECRET`, `REFRESH_SECRET`, `TOTP_ENCRYPTION_KEY`, `HEADSCALE_API_KEY`, and `DATABASE_URL` are set correctly. Do not print secrets in logs or chat. |
| API reports Headscale unavailable or returns a Headscale error | Headscale is stopped, the API URL is wrong, or the server-side API key is invalid. | Run `docker compose ps headscale`, inspect `docker compose logs headscale`, check `HEADSCALE_URL` for the API runtime, and verify the API key was created by the running Headscale instance. |
| A browser cannot reach the API | API process/container is stopped, the portal API base URL is wrong, or the browser origin is not allowed. | Check the API logs and the portal’s configured API URL. Confirm the exact local origin is included in `CORS_ORIGIN`. |
| Tailscale client cannot reach the login server | The Headscale URL is not reachable from the client, DNS/TLS is incorrect, or the server URL is inconsistent. | Check `HEADSCALE_PUBLIC_URL`, Headscale `server_url`, DNS, TLS, and the network path from that client. A URL using `localhost` works only for a client on the same host. |
| Pre-Auth Key creation fails | The target User is inactive, the API cannot reach Headscale, or Headscale rejects the requested key settings/tags. | Read the API’s error message; verify the target User and Headscale health. The API assigns Role Tags from the User role, so do not try to override them in the client. |
| Node enrolls under the wrong User or tag | The key was issued for a different User or an old key was reused. | Expire the test key, sign in as the intended User, mint a new key, and verify the Node in the Admin Nodes view. Do not manually edit the client-side role. |
| Node appears, but a private destination is unreachable | No route is advertised/approved, ACL denies the destination, return routing is absent, or the target firewall blocks traffic. | Inspect the live ACL Policy, the Subnet Router’s advertised and approved routes, the target host firewall, and return routing. Test with an allowed protocol/port. |
| HuJSON policy cannot be saved | The document is invalid or has unsupported policy content. | Validate the HuJSON syntax, compare with a known-good template, and make a small change. Keep a copy of the known-good policy before editing. |
| PostgreSQL connection refused | The container is stopped, the port conflicts, or `DATABASE_URL` does not match the Compose settings. | Run `docker compose ps postgres`, inspect its logs, verify `POSTGRES_PORT`, and make sure host-run Prisma commands use the matching URL. |
| `npm test` cannot connect to the database | The test database is unavailable or its schema is not migrated. | Keep the expected local database running and follow the test setup documented in the workspace. Do not run destructive reset commands unless you intend to discard that database. |
| Cloud deployment instructions appear inconsistent with Compose | The checked-in cloud Compose files are not yet v2-ready. | Stop and use local development instead. Do not expose or run the legacy cloud stack as a v2 deployment. |

## Environment reference

The root `.env` is local and must remain untracked/private. `npm run env:init` creates it from `.env.example`; inspect settings before using them. For the current v2 local flow, the important settings are:

| Variable | Purpose / expected form |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | Local PostgreSQL configuration. |
| `DATABASE_URL` | Prisma connection string for host-run API and migration commands. |
| `JWT_SECRET`, `REFRESH_SECRET` | Independent random session-signing secrets. |
| `TOTP_ENCRYPTION_KEY` | 64 hexadecimal characters for TOTP secret encryption. |
| `HEADSCALE_URL` | API-to-Headscale address; use the service DNS name inside Compose or loopback for a host-run API. |
| `HEADSCALE_PUBLIC_URL` | Login-server URL that must be reachable from enrolled Tailscale clients. |
| `HEADSCALE_API_KEY` | Private server-to-server API credential. Never expose it to the portal. |
| `AUTH_DIRECTORY_MODE` | User Directory Adapter implementation; local mode is `local_prisma`. |
| `CORS_ORIGIN` | Allowed portal origins, such as the three local development origins. |
| `VITE_API_URL` | API base URL used by the portal build/runtime configuration. |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_EMAIL` | Optional seed inputs; set only for the seed command and clear the password afterwards. |

Do not use unrelated legacy variables in `.env.example` as part of the v2 Headscale workflow. The cloud template must be revised before it is used.

## Clean shutdown

1. Stop host-run API and portal processes with **Ctrl+C**.
2. If practical, disconnect or shut down disposable Tailscale test clients and expire unused Pre-Auth Keys.
3. Stop local containers while retaining data:

   ```bash
   docker compose down
   ```

This keeps named PostgreSQL and Headscale volumes. Do not use `docker compose down -v` unless you deliberately want to erase both services’ stored state. For a disposable environment, remove its volumes only after confirming which data they contain.

---

**Back to:** [Tutorial index](README.md) · **Start over:** [00 Overview & Setup](00-overview-and-setup.md)
