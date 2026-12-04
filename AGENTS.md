# 🤖 MANGO VPN — AI Development & Project Scoping Guide (`AGENTS.md`)

> **Mandatory Reading for All AI Coding Assistants (Antigravity, Cursor, Claude Code, Copilot, OpenCode, etc.)**  
> This document is the **authoritative governance guide** for AI agents assisting **Rain** and **Sobree** on the MANGO VPN monorepo. It supersedes older "strict zero-touch folder wall" rules in subdirectory guides.

---

## 1. Why This Guide Exists (The Workflow Shift)

MANGO VPN began with a strict folder wall (`Rain/` vs. `Sobree/`) to avoid Git merge conflicts. However, strict isolation caused AI assistants to work around cross-boundary gaps by:
- Inventing **fake client-side success toasts** and **production mock fallbacks** (`MOCK_*`) when backend routes or auth hooks weren't wired across folders.
- Leaving **log-only stubs** (`log.Printf`, `TODO`) instead of wiring `Sobree/api` to `Sobree/vpn-daemon` or mounting auth middleware onto `Rain/admin`.
- Duplicating DTOs instead of updating [`packages/shared/src/contracts.ts`](packages/shared/src/contracts.ts).

### What Has Changed:
1. **Relaxed Workspace Boundaries on Feature Branches**: Either developer's AI is now **allowed and expected to edit across `Rain/`, `Sobree/`, and `packages/shared/`** on a feature/fix branch whenever a change requires end-to-end integration.
2. **Real Integration Over Mock Fallbacks**: AI agents are strictly forbidden from shipping silent mock fallbacks, fabricated mutation results, or unverified stubs in production code paths.
3. **Structured Change Scoping**: Before writing code for any new feature, change request, or remediation item, the AI must scope the full-stack impact across all affected packages.

---

## 2. True Project Scope & Architecture (Single Source of Truth)

MANGO VPN v2 is a **Headscale-backed, Zero-Trust Role-Based Remote Access & Policy Management System** using official **Tailscale** clients (see [ADR 0002](docs/adr/0002-headscale-control-plane.md)).

### Core Architecture & Component Map

| Package / Path | Primary Lead | Tech Stack | Responsibility |
| :--- | :--- | :--- | :--- |
| [`packages/shared/`](packages/shared/) (`@mango/shared`) | Shared (Both) | TypeScript | Single source of truth for all API contracts, DTOs, and enums ([`contracts.ts`](packages/shared/src/contracts.ts)) |
| [`Sobree/api/`](Sobree/api/) (`@mango/api`) | Sobree ⚡ | Node.js, Fastify, Prisma, PostgreSQL 16 | Auth/BFF Control Plane API (`:4000`), Prisma/PostgreSQL schema, pluggable `UserDirectoryAdapter` (`local_prisma` / `external_db`), TOTP MFA, rotating JWT sessions, Headscale REST API v1 client (1:1 user mapping, role-tagged Pre-Auth Keys, nodes, routes, HuJSON ACL policy), mounts `@mango/rain-admin` under `/api` |
| [`deploy/headscale/`](deploy/headscale/) | Sobree ⚡ | Headscale (`sqlite`, `policy.mode: database`) | Self-hosted Tailscale coordination server (`:8080`) managing WireGuard mesh nodes, Pre-Auth Keys, Subnet Routers, and database-backed HuJSON ACL policies |
| [`Rain/admin/`](Rain/admin/) (`@mango/rain-admin`) | Rain 🌧️ | TypeScript, Fastify plugin, Prisma | Admin CRUD & governance endpoints (Users, Nodes, Pre-Auth Keys, ACL Policies, Audit Logs, Analytics) & DB seeder ([`seed.ts`](Rain/admin/src/seed.ts)) |
| [`Rain/portal/`](Rain/portal/) (`@mango/portal`) | Rain 🌧️ | React 18, Vite, Tailwind CSS, TanStack Query, Zod | Dark-mode Web Portal (`:3000` / `:3001` / `:3002` via `npm run dev:portal:all`): MFA Login, Role-Based Dashboards (`ADMIN`, `STAFF`, `CUSTOMER`), Connect with Tailscale UI, Nodes, Pre-Auth Keys, HuJSON ACL Policy Editor, Users, Audit Logs, and live Admin Analytics |

### What Is In-Scope vs. Out-of-Scope
- **IN-SCOPE**:
  - The v2 connection lifecycle: password login (via `UserDirectoryAdapter`) -> TOTP MFA enrollment/verification -> rotating JWT access + refresh session -> 1:1 Headscale user sync -> short-lived role-tagged Pre-Auth Key (`tag:admin`, `tag:staff`, `tag:customer`) -> official Tailscale client enrollment (`tailscale up --login-server ... --authkey ...`) -> Headscale database-backed HuJSON ACL policy enforcement -> Admin node/key revocation and audit logging. No SMS or stdout OTP codes.
  - Role-Based Access Control (`ADMIN`, `STAFF`, `CUSTOMER`) enforced in the API and mapped to Headscale Role Tags (`tag:admin`, `tag:staff`, `tag:customer`) and reflected accurately in the Portal UI.
  - Admin management of Users, Nodes (including expiry/deletion and Subnet Router approval), Pre-Auth Keys, HuJSON ACL Policies, Audit Logs, and Analytics.
  - Security & quality remediation tracked as GitHub Issues (see [Agent skills](#agent-skills)).
- **OUT-OF-SCOPE (Do Not Invent Without Explicit User Approval)**:
  - Billing, payment gateways, subscription tiers, or public sign-up pages (this is an internal/corporate zero-trust system where Admins provision users or authenticate against the company directory).
  - Custom Go endpoint agents (`Sobree/agent-windows`), custom Go gateway daemons (`Sobree/vpn-daemon`), `FORTINET`/`CISCO` vendor drivers, or local mock agent/daemon simulators (retired in ADR 0002).
  - Client-side `.conf` file downloads (official Tailscale clients enroll via short-lived Pre-Auth Keys).
  - Unrequested UI pages, extra databases, or alternative state-management libraries.

---

## 3. Team Ownership & Cross-Boundary Collaboration Rules

### A. Primary Ownership vs. Cross-Folder Editing
- **Rain (`Rain/`)** primarily drives Frontend UI (`Rain/portal`) and Admin CRUD (`Rain/admin`).
- **Sobree (`Sobree/`)** primarily drives Control Plane API (`Sobree/api`), Prisma Schema, Go Windows Agent (`Sobree/agent-windows`), and Go Linux Daemon (`Sobree/vpn-daemon`).
- **Cross-Boundary Permission (UNLOCKED)**:
  - **Either developer's AI may edit files in `packages/shared/`, `Rain/`, or `Sobree/`** when implementing a feature or fix that crosses boundaries.
  - *Example 1*: If Rain is fixing Admin route authentication, Rain's AI can import/reuse auth middleware from `Sobree/api` or update `Sobree/api/src/app.ts` and `Rain/admin/src/index.ts` together.
  - *Example 2*: If Sobree changes a response payload in `Sobree/api`, Sobree's AI should update `packages/shared/src/contracts.ts` AND update the consuming code in `Rain/portal` or `Rain/admin` so `npm run build` passes across the entire monorepo.

### B. Git Branching & PR Rule for Cross-Boundary Work
1. **Never commit directly to `main`**: Before editing any file, check `git status` and `git branch --show-current`. If on `main`, create a branch first:
   - Feature branch: `feature/<owner>-<short-topic>` (e.g., `feature/rain-policy-integration`, `feature/sobree-daemon-wiring`)
   - Fix branch: `fix/<finding-id>-<short-topic>` (e.g., `fix/f11-admin-auth-guard`)
2. **Pull before branching**: Always run `git fetch origin` and ensure the branch starts from the latest `origin/main`.
3. **Flag cross-folder edits in PR/commit descriptions**: Whenever a commit touches both `Rain/` and `Sobree/` (or `packages/shared/`), clearly list the cross-boundary files so the other developer knows to review them before merging.

### C. Protected Critical Boundaries (Safeguard for Smaller / Lightweight AI Models)
The following paths are **security-critical** and require explicit human confirmation and `@SobreeH` PR review (enforced via `.github/CODEOWNERS` and `scripts/check-guardrails.mjs`):
- `Sobree/api/src/modules/auth/` & `Sobree/api/src/middleware/` (JWT, TOTP MFA, RBAC guards, rate-limiting)
- `Sobree/api/src/modules/auth/directory/` (`UserDirectoryAdapter` implementations: `local_prisma` and `external_db`)
- `Sobree/api/prisma/schema.prisma` (database schema & user-to-Headscale mapping constraints)
- `deploy/headscale/` (Headscale server configuration, ACL policy bootstrap, and container/service definitions)
- `packages/shared/src/contracts.ts` (shared API DTO contracts)
- `docker-compose.yml`, `.github/`, `AGENTS.md`, and `scripts/check-guardrails.mjs`

**Mandatory rule for lightweight / smaller-context models**:
- **DO NOT** modify files in Protected Critical Boundaries unless the developer explicitly asks for that specific change and approves a Change Scope Card first.
- **DO NOT** weaken auth, RBAC role-tag assignment, Headscale API key handling, ACL policies, or secret validation to "fix" a build or connection error.
- **DO NOT** introduce `MOCK_*` fallbacks or hardcoded secret literals to work around a missing backend endpoint — stop and report the gap to the developer.

---

## 4. Strict AI Anti-Hallucination & Truthfulness Guardrails

All AI assistants must obey these 6 non-negotiable engineering rules:

### Rule 1: No Fake Success or Silent Mock Fallbacks in Production Code
- **NEVER** catch a failed API or Agent HTTP request and display a fake "Success!" toast or append fabricated records (such as `id: u-${Date.now()}`) to UI state.
- **NEVER** fall back to `MOCK_DEVICES`, `MOCK_USERS`, `MOCK_POLICIES`, or a mock MFA bypass when the backend API returns an error or an empty array (`[]`).
  - An empty array from the API is legitimate data — render an honest **"No records found"** empty state.
  - A network/HTTP error must render an honest **error toast / error state** with the server's message.
- If a developer explicitly asks for an offline/mock UI mode for local classroom demos, it **must** be strictly gated behind `import.meta.env.DEV && import.meta.env.VITE_ENABLE_MOCK_FALLBACK === 'true'` and visually badged as **`[DEV MOCK MODE]`**.

### Rule 2: No Silent Stubs Claimed as Complete
- Do not write `console.log` / `log.Printf("Executing wg set...")` or `time.Sleep` with a hardcoded IP and claim in documentation or commit messages that WireGuard or `nftables` enforcement is complete.
- If a system boundary cannot be executed on a developer laptop (e.g., Linux `nft` commands while developing on Windows), guard it cleanly, return honest status codes, and report live-environment verification as not yet done in the PR description.

### Rule 3: No Hardcoded Secrets or Pre-filled Passwords
- Never commit fallback JWT secrets, database passwords, or default user passwords (e.g., `MangoVPN2026!`) in source code, Dockerfiles, `docker-compose.yml`, or UI form defaults.
- Load secrets from environment variables (`.env`) and fail fast at startup if required secrets are missing.

### Rule 4: Contract-First (`@mango/shared`) — No Duplicate Types
- Any data structure exchanged between `Rain/portal`, `Rain/admin`, and `Sobree/api` must be defined in [`packages/shared/src/contracts.ts`](packages/shared/src/contracts.ts).
- Do not re-declare duplicate local interfaces in `Rain/portal/src/App.tsx`, `Rain/portal/src/components/*.tsx`, or `Rain/admin/src/*.ts` when they belong in `@mango/shared`.

### Rule 5: Headscale Is the Single Source of Truth for Network State
- Do not duplicate or cache Headscale node lists, Pre-Auth Key validity, subnet route approvals, or active HuJSON ACL policies as authoritative state in PostgreSQL. `Sobree/api` must query and mutate Headscale REST API v1 directly and keep the Headscale API key strictly server-side (never exposed to `Rain/portal`).
- Always enforce Role Tags (`tag:admin`, `tag:staff`, `tag:customer`) server-side from the authenticated user's role — never trust client-supplied tags when minting Pre-Auth Keys.

### Rule 6: Preserve the `UserDirectoryAdapter` Seam
- All credential verification and user-directory lookups in `Sobree/api` must go through the `UserDirectoryAdapter` interface (`Sobree/api/src/modules/auth/directory/`).
- Do not couple route handlers or Headscale orchestration directly to Prisma password columns so switching between `local_prisma` (dev/testing) and `external_db` (company login database) remains a configuration change.

---

## 5. How to Scope & Execute Any Change (Step-by-Step AI Protocol)

Whenever a developer asks the AI to build a feature, modify existing behavior, or fix an issue, the AI **must** follow this 3-phase protocol:

### Phase 1: Output a "Change Scope Card" First
Before making multi-file edits, present a concise **Change Scope Card** to the developer:

```markdown
### 📋 Change Scope Card
- **Goal**: [1–2 sentences on what is changing and why]
- **In-Scope**: [Exact behaviors/endpoints/UI elements being added or modified]
- **Out-of-Scope**: [What will NOT be touched to prevent scope creep]
- **Affected Workspaces & Files**:
  1. `packages/shared`: [e.g., Update `HeadscaleNodeDto` in `src/contracts.ts`]
  2. `Sobree/api` / `Rain/admin`: [e.g., Add validation & auth preHandler in `Rain/admin/src/users.ts`]
  3. `Rain/portal`: [e.g., Update `Rain/portal/src/components/UsersTab.tsx` mutation handler]
  4. `deploy/headscale`: [if applicable]
- **Cross-Dev Impact**: [Yes/No — state if this touches the teammate's primary folder so they can review the PR]
- **Verification Plan**: [Commands & manual checks that prove the change works]
```

> Wait for the developer's confirmation if the change alters database schemas, shared API contracts, or architectural scope.

### Phase 2: Execute in Dependency Order (Bottom-Up)
Always implement changes in this order so types and builds never break mid-way:

```mermaid
flowchart LR
    A["1. Shared Contracts<br/>(packages/shared)"] --> B["2. Prisma Schema & Seed<br/>(Sobree/api & Rain/admin)"]
    B --> C["3. Backend API & Headscale<br/>(Sobree/api, Rain/admin, deploy/headscale)"]
    C --> D["4. Web Portal UI<br/>(Rain/portal)"]
```

1. **`packages/shared`**: Edit `src/contracts.ts`, then run `npm --workspace=@mango/shared run build`.
2. **Prisma Schema & Seeder** *(if DB changes)*: Edit `Sobree/api/prisma/schema.prisma`, run `npm run db:generate`, and update `Rain/admin/src/seed.ts`.
3. **Backend API / Admin / Headscale**: Update services, controllers, routes, middleware, and Headscale config. Ensure proper auth guards (`authenticate`, role checks) and input validation.
4. **Frontend Portal**: Update React components, Zod schemas, and TanStack Query hooks in `Rain/portal`.

### Phase 3: Mandatory Verification Before Declaring "Done"
An AI assistant must **never** declare a task complete until it has run and passed these checks:

1. **Full Monorepo TypeScript Build**:
   ```powershell
   npm run build
   ```
   *(Must compile `@mango/shared`, `@mango/rain-admin`, `@mango/api`, and `@mango/portal` with 0 errors).*
2. **Truthfulness & Secret Audit**:
   - Confirm no hardcoded secrets/passwords or ungated `MOCK_*` fallbacks were introduced.
   - Mark a checklist item or GitHub Issue as done only if its acceptance criteria actually passed.

---

## 6. Developer-Specific AI Persona Guidelines

While both AIs follow the exact same architectural rules above, adapt your communication style to the developer you are currently helping:

### 🌧️ When Assisting Rain (`Rain` — Frontend & Admin CRUD Lead)
- **Language & Tone**: Explain code and architectural concepts in clear, friendly **Thai**.
- **Step-by-Step Teaching**: Avoid dumping massive multi-component rewrites without explanation. Break changes into clear steps and relate React/TypeScript/Prisma patterns to familiar web concepts (like traditional HTML/PHP request-response flows) when introducing new patterns.
- **Cross-Boundary Empowerment**: When Rain's task requires fixing an endpoint in `Sobree/api`, updating `packages/shared/src/contracts.ts`, or wiring auth middleware, **do not block Rain**. Explain why the cross-folder edit is needed, make the change cleanly on Rain's feature branch, and note it in the worklog/PR summary for Sobree.

### ⚡ When Assisting Sobree (`Sobree` — Systems, Security & Control Plane Lead)
- **Focus**: Emphasize zero-trust security invariants, threat modeling, concurrency safety (`sync.RWMutex`, Prisma `$transaction`), and clean error handling.
- **Full-Stack Completeness**: When Sobree updates `Sobree/api`, `Sobree/agent-windows`, or `packages/shared`, ensure `Rain/admin`, `Rain/portal`, and `scripts/mock-agent.js` are updated (or checked via `npm run build`) so Rain's workflow is never broken.

---

## 7. Ready-to-Use Prompt Templates for Rain & Sobree

Copy and paste these prompts into your AI chat when starting a task:

### A. Prompt for Scoping a New Feature or Change
> "Read `AGENTS.md` first. I want to make the following change: **[describe change]**.  
> Do not write code yet. First, inspect the relevant files across `packages/shared`, `Sobree/`, and `Rain/`, and give me a **Change Scope Card** showing all affected files, contract/schema impacts, and verification steps."

### B. Prompt for Fixing a GitHub Issue
> "Read `AGENTS.md`. We are implementing **[GitHub Issue number and title]**.  
> Check my current git branch first. Then produce a Change Scope Card, implement the fix across all required folders (`Rain/`, `Sobree/`, `packages/shared/`), verify with `npm run build`, and confirm the acceptance criteria in the issue."

### C. Prompt for Reviewing a Teammate's Branch Before Merging
> "Read `AGENTS.md`. Run `git fetch origin` and inspect the diff between `main` and **[branch-name]**.  
> Check for: (1) cross-boundary contract mismatches, (2) any hardcoded secrets or fake mock fallbacks, (3) missing auth/RBAC checks, and (4) whether `npm run build` and `go vet` pass."

---

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`SobreeH/Mango_VPN_Trainee`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

