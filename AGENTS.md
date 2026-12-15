# MANGO VPN — Agent Guardrails

**Active Rolling Phase Window**: `Phase 2 Verification (#105) + Phase 3 AWS & SSO (#116) + Phase 4 Capstone Handover (#127)`  
[ADR-0003](docs/adr/0003-open-source-vpn-foundation.md), [ADR-0004](docs/adr/0004-phase2-gns3-lab-architecture.md), [ADR-0005](docs/adr/0005-phase3-aws-and-sso-architecture.md), and [ADR-0006](docs/adr/0006-full-surface-mango-branding.md) are **Accepted**. Under the **Rolling Phase Window**, Track A and Track B advance across phases independently once a phase's `shared-contract` specification merges; human verification milestones (`#110`, `#126`, `#124`, `#134`) gate closing their phase map only and never block `ready-for-agent` coding.

## Context Pointers

- **Architecture decisions (source of truth)**: read [`docs/adr/0003-open-source-vpn-foundation.md`](docs/adr/0003-open-source-vpn-foundation.md), [`docs/adr/0004-phase2-gns3-lab-architecture.md`](docs/adr/0004-phase2-gns3-lab-architecture.md), [`docs/adr/0005-phase3-aws-and-sso-architecture.md`](docs/adr/0005-phase3-aws-and-sso-architecture.md), [`docs/adr/0006-full-surface-mango-branding.md`](docs/adr/0006-full-surface-mango-branding.md), and [`contracts/netbird-integration.md`](contracts/netbird-integration.md) before writing any code.
- **Project scope & phased roadmap**: read [`.requirements/REQUIREMENTS.md`](.requirements/REQUIREMENTS.md) (Thai: [`.requirements/REQUIREMENTS.th.md`](.requirements/REQUIREMENTS.th.md)).
- **Domain terminology**: read [`GLOSSARY.md`](GLOSSARY.md) before naming tables, APIs, types, or docs; use canonical terms (`Device`, `VPN Client`, `VPN Peer`, `Routing Peer`, `VPN Session`, `VPN Policy`, `Posture Check`, `Audit Event`, `Companion Portal`, `Admin Dashboard`) and avoid listed synonyms.
- **OpenCode delegation (`psu-dot-blue`)**: load the global `provision-psu-models` skill (`~/.gemini/config/skills/provision-psu-models/SKILL.md`) before spawning OpenCode CLI workers.

## Strict Track Ownership & Directory Boundaries

Two developers work in parallel using agentic coding. **Hard-stop rule**: before editing any file, verify it belongs to your developer's track. If a task seems to require editing a file outside your track, **STOP and ask the human** instead of editing it.

| Track | Owner | Allowed Directories (Editable) | Forbidden Without Cross-Dev Approval |
| :--- | :--- | :--- | :--- |
| **Track A (`track:a`)** | **Rain** (`@Muhammadfarid09`) | `apps/companion/**`, `theme/**` | `infra/**`, `lab/**`, `contracts/**`, `GLOSSARY.md`, `docs/adr/**`, `.github/**`, `.githooks/**` |
| **Track B (`track:b`)** | **Sobree** (`@SobreeH`) | `infra/**`, `lab/**` | `apps/companion/**`, `theme/**`, `contracts/**`, `GLOSSARY.md`, `docs/adr/**`, `.github/**`, `.githooks/**` |
| **Shared (`shared-contract`)** | **Rain + Sobree** | `contracts/**`, `GLOSSARY.md`, `docs/adr/**`, `docs/agents/**`, `docs/capstone/**`, `README.md`, `AGENTS.md`, `.agents/**`, `.github/**` | Requires `shared-contract` PR label and explicit review from both developers |

> **CI enforces boundaries & review policy**:
> - `.github/workflows/ci.yml` fails any PR that edits both Track A (`apps/companion/`, `theme/`) and Track B (`infra/`, `lab/`) paths unless the PR carries the `shared-contract` label.
> - **Track-local PRs** (`track:a` only or `track:b` only) merge without waiting on human turnaround once all technical CI jobs pass, and automatically receive a partner review request + `needs-peer-check` label for **asynchronous cross-checking** (cleared when the partner submits an `APPROVED` review pre-merge or a `COMMENT` review post-merge).
> - **`shared-contract` PRs** (`contracts/`, `GLOSSARY.md`, `docs/adr/`, `docs/agents/`, `AGENTS.md`, `.github/`, `.githooks/`) are blocked by `.github/workflows/peer-review.yml` until the partner submits an `APPROVED` GitHub review.
> - **Cross-OS Verification (Sobree on Linux ↔ Rain on Windows)**: `.gitattributes` enforces `LF` on scripts/hooks/configs (`CRLF` on `.ps1`), and `infra/docker-compose.yml` provides `--profile tools` (`infra-tools`) so Rain can run `infra/scripts/*` on **Windows Docker Desktop** with zero host Bash 4 / `python3` / `openssl` setup.

## Bilingual Language Policy & Developer Auto-Identification (ภาษาไทย / English)

- **Prompt Language → Developer & Track Heuristic**:
  - **Thai prompt (ภาษาไทย)** → assume the active developer is **Rain (`track:a`, `@Muhammadfarid09`)**. Reply in **Thai** and enforce **Track A** boundaries (`apps/companion/**`, `theme/**` only).
  - **English prompt** → assume the active developer is **Sobree (`track:b`, `@SobreeH`)**. Reply in **English** and enforce **Track B** boundaries (`infra/**`, `lab/**` only).
  - When uncertain (or when a task touches `shared-contract` files), verify the active GitHub user with `gh api user --jq .login` (`Muhammadfarid09` = Rain / `track:a`, `SobreeH` = Sobree / `track:b`) and ask before editing outside the confirmed track.
- **Guardrails Apply Equally**: Enforce **100% of the guardrails** in this file regardless of prompt language.
- **Code & Git**: Keep code identifiers, DB columns, API paths, branch names, and commit messages in **English** using canonical [`GLOSSARY.md`](GLOSSARY.md) terms (`Device`, `VPN Client`, `VPN Peer`, `Routing Peer`, `VPN Session`, `VPN Policy`, `Posture Check`, `Audit Event`, `Companion Portal`, `Admin Dashboard`). PR descriptions and issue comments may be English or bilingual (Thai + English).

### สรุปกฎเหล็กสำหรับนักพัฒนาและ AI Agent (Thai Quick Guardrails — Track A / Rain)

- **ขอบเขตโฟลเดอร์ (ห้ามแก้ข้ามสายเด็ดขาด)**:
  - **Rain (`track:a`)** แก้ไขได้เฉพาะ `apps/companion/**` และ `theme/**` เท่านั้น
  - **ห้ามแก้ไข** `infra/**`, `lab/**`, `contracts/**`, `GLOSSARY.md`, `docs/adr/**`, `.github/**`, `.githooks/**` หากงานดูเหมือนต้องแก้ไฟล์เหล่านี้ให้ **หยุดและถามคนก่อนเสมอ**
- **กฎลิขสิทธิ์ AGPLv3 & BSD-3 ([ADR-0006](docs/adr/0006-full-surface-mango-branding.md))**: ห้ามแก้ไขหรือ vendor ซอร์สโค้ดของ `netbird-server` ลงใน Git โดยเด็ดขาด ส่วน `Admin Dashboard` (`AGPLv3` pinned build ใน `infra/dashboard/` พร้อมลิงก์ดาวน์โหลดซอร์สโค้ดตาม Section 13 ที่ `/downloads/mango-dashboard-source.tar.gz`) และ Windows `VPN Client` (`BSD-3-Clause` pinned build ใน `infra/vpn-client/` ที่คงประกาศลิขสิทธิ์ BSD-3) ให้ปรับสกินผ่านไฟล์แบรนด์ใน `theme/` และสคริปต์ build ใน `infra/` เท่านั้น
- **ความปลอดภัย / ความลับ**: ห้าม commit ไฟล์ `.env`, `*.key`, `*.pem`, `*.crt`, `*.conf` หรือ log รหัสผ่าน / JWT / OIDC token / NetBird PAT ให้ commit เฉพาะ `.env.example`
- **ขั้นตอนการทำงานทุกครั้ง (ไม่ต้องใช้ Slash Skill ก็ทำตามได้)**:
  1. ตั้งค่า git hooks ครั้งแรกหลัง clone: `git config core.hooksPath .githooks`
  2. อ่าน GitHub Issue ด้วย `gh issue view <เลข>` แล้วตรวจสอบว่าเป็น `track:a`, ไม่มีตัวบล็อก (`blockedBy` เปิดอยู่ = 0) และยังไม่มีคนรับงาน
  3. กดรับงานก่อนเขียนโค้ด: `gh issue edit <เลข> --add-assignee @me`
  4. สร้าง branch ใหม่จาก `origin/main` เสมอ (`git fetch origin main && git checkout -b feat/<เลข>-<ชื่อสั้น> origin/main`) — **ห้าม commit/push ตรงเข้า `main` และห้าม force-push**
  5. พัฒนาเฉพาะใน `apps/companion/` หรือ `theme/` แล้วรัน `lint`, `typecheck`, และ `test` ให้ผ่านทั้งหมด
  6. เช็ก merge conflict กับ `origin/main` ก่อนเปิด PR แล้วเปิด PR เข้า `main` พร้อมระบุ `Closes #<เลข>`, กรอกวิธีตรวจสอบข้ามเครื่องในส่วน **Peer Verification**, และติด label `track:a`
     - **Merge & Cross-Check**: PR ที่แก้เฉพาะ `track:a` (`apps/companion/**`, `theme/**`) สามารถกด Merge ได้ทันทีเมื่อ CI ผ่านทั้งหมดโดยไม่ต้องรออีกฝั่ง โดยระบบจะติดป้าย `needs-peer-check` เพื่อให้อีกคนมาตรวจย้อนหลัง (ส่วน PR ที่แตะ `shared-contract` ต้องรอ `APPROVED` จากทั้งสองคนเสมอ)
     - **การตรวจงานฝั่ง `infra/` บน Windows**: ใช้ Docker Desktop รัน `docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/<ชื่อสคริปต์>` ได้ทันทีโดยไม่ต้องลง Linux Bash/Python บน Windows
- **โหมดอัตโนมัติ (`/mango-autopilot`) และตัวอย่างคำสั่ง (Prompt) ที่ Rain ใช้สั่ง AI ได้ทันที**:
  - รองรับทั้ง **Gemini Antigravity**, **Zed**, **Claude Code**, และ **OpenCode** บน Windows & Linux (ดูขั้นตอนเต็มใน [`.agents/skills/mango-autopilot/SKILL.md`](.agents/skills/mango-autopilot/SKILL.md))
  - AI จะตรวจ PR ที่ติด `needs-peer-check` ก่อน → รับงาน `ready-for-agent` ถัดไปใน `track:a` → คอมเมนต์แผนและผลทดสอบลงใน Issue + อัปเดต Phase Map (`Decisions so far`) → เปิด/Reopen Issue ได้อัตโนมัติเมื่อเจอบั๊กหรือความต้องการที่ขาด (ห้ามแก้โฟลเดอร์ข้ามสาย ให้เปิด Issue ฝากอีกฝั่งแทน)
  > `/mango-autopilot` หรือ `อ่าน AGENTS.md แล้วรัน /mango-autopilot เพื่อตรวจ PR ของเพื่อนและทำตั๋ว Track A ถัดไปจนถึงจุดพักตรวจของคน`

## Zero-Skill Agentic Workflow (Mandatory for Every Task)

Follow these steps in order even if no slash-command skill was invoked:

1. **Activate hooks once per clone**: `git config core.hooksPath .githooks`
2. **Read the GitHub issue first**: `gh issue view <number> --json number,title,body,labels,assignees,blockedBy`
   - Verify the issue matches your track (`track:a` for Rain, `track:b` for Sobree).
   - Verify it has **0 open blockers** and is not assigned to the other developer.
   - Check the ticket's **Allowed paths** and **Do NOT touch** sections.
3. **Claim the issue before coding**: `gh issue edit <number> --add-assignee @me`
4. **Create a dedicated feature branch from latest `origin/main`**:
   ```bash
   git fetch origin main && git checkout -b feat/<issue-number>-<short-slug> origin/main
   ```
   Never commit or push directly to `main`, never force-push, and never run destructive resets (`git reset --hard`, `git clean -fd`).
5. **Implement strictly inside your Allowed Directories**, run local linters/typechecks/tests, and verify against the issue's acceptance criteria.
6. **Check for merge conflicts before opening a PR**:
   ```bash
   git fetch origin main && git merge-tree "$(git merge-base HEAD origin/main)" HEAD origin/main
   ```
7. **Open a Pull Request** targeting `main`, include `Closes #<number>`, fill out every checkbox and the **Peer Verification (Linux & Windows)** reproduction commands in [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md), and apply your track label (`track:a`, `track:b`, or `shared-contract`):
   - **Track-local PRs**: May merge immediately once required CI checks are green; check open/merged partner PRs tagged `needs-peer-check` asynchronously and submit a review (`APPROVE` pre-merge or `COMMENT` post-merge) to clear `needs-peer-check`.
   - **`shared-contract` PRs**: Must wait for an explicit `APPROVED` review from the partner developer.
8. **Update the Issue & Parent Phase Map**: Post a start/plan comment upon claiming, post a resolution & verification summary upon merge, and append a 1-line entry + link under `## Decisions so far` on the parent Phase Map (`#105`, `#116`, `#127`).

## Semi-Autonomous Autopilot (`/mango-autopilot`) & Dynamic Issue Lifecycle

Invoke [`/mango-autopilot`](.agents/skills/mango-autopilot/SKILL.md) in **Gemini Antigravity**, **Zed**, **Claude Code**, or **OpenCode** (or run `python3 .agents/skills/mango-autopilot/scripts/frontier.py`) to drain unblocked `ready-for-agent` tickets continuously (using a fresh subagent / `run_workflow` step per ticket):

1. **Peer-Check First**: Audit any partner PR tagged `needs-peer-check` using its **Peer Verification** commands before claiming new feature tickets.
2. **Bounded Issue Creation (`gh issue create`)**: Agents may create child issues under the active Phase Map + wire native `blocked_by` edges **only** for discovered bugs/regressions, missing acceptance prerequisites, cross-track requests (filing a ticket for the partner instead of touching forbidden directories), or splitting >1-session tickets — **never** for unrequested scope outside Phases 2–4.
3. **Reopening Closed Issues (`gh issue reopen`)**: If peer verification, CI, or E2E testing reveals that a closed issue regressed or failed its acceptance criteria, reopen that issue (and reopen its parent Phase Map if already closed) with exact reproduction evidence, reset `ready-for-agent`, and cap automatic reopens at **2 per issue** before escalating to `ready-for-human` + `needs-info`.
4. **Four Human Checkpoints (Pause Gates)**: Pause and emit a concise **Checkpoint Brief** at: (a) `shared-contract` partner approvals, (b) live AWS spend / real DNS / corporate SSO credentials (`#126`), (c) multi-VM / physical E2E & capstone sign-offs (`#110`, `#124`, `#134`), and (d) a **3-strike CI/test failure breaker** (`ready-for-agent` → `needs-info`).

## VPN, Legal & Security Invariants

- **Upstream License & AGPLv3 Guardrail ([ADR-0006](docs/adr/0006-full-surface-mango-branding.md))**: **NEVER modify `netbird-server` source code or vendor upstream NetBird repositories into Git.** Deploy `netbird-server` unmodified, keep `apps/companion/` communicating solely over NetBird's HTTP REST API, serve the Corresponding Source archive (`/downloads/mango-dashboard-source.tar.gz`) with prominent UI attribution for the pinned `AGPLv3` `Admin Dashboard` build (`infra/dashboard/`), and retain NetBird's `BSD-3-Clause` copyright notices in the pinned Windows `VPN Client` build (`infra/vpn-client/`).
- **Secrets**: Load runtime secrets and config from `.env` files; commit only `.env.example` templates. Never commit `.env`, `*.key`, `*.pem`, `*.crt`, `privatekey`, `presharedkey`, or WireGuard `*.conf` files.
- **Logging**: Never log raw passwords, JWTs, OIDC tokens, NetBird PATs, TOTP secrets, or WireGuard private keys.
- **Auth & Mock Boundary**: Keep `NETBIRD_API_MODE=mock` strictly for local dev/tests; production paths must authenticate via NetBird's OIDC issuer (embedded Dex in Phase 1–2 → company SSO in Phase 3) and enforce TOTP MFA + `VPN Policy`.

## Completion Criterion

A task is done only when all of the following hold:
1. Edits stay strictly within the assigned track's Allowed Directories and respect `GLOSSARY.md`, `contracts/netbird-integration.md`, and `docs/adr/`.
2. All available linters, typechecks, and tests pass (and CI is green on the PR).
3. Merge-conflict check against `origin/main` is clean and no secrets or untracked junk are staged.

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`SobreeH/Mango_VPN_Trainee`) via the `gh` CLI, with `track:a` (Rain), `track:b` (Sobree), and `shared-contract` labels plus assignee claiming for 2-dev parallel work. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) plus `track:a` (Rain), `track:b` (Sobree), and `shared-contract` routing labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root), shared across Track A (Rain) and Track B (Sobree). See `docs/agents/domain.md`.
