# MANGO VPN — Agent Guardrails

**Current Phase**: `Phase 0 — Open-Source Foundation Evaluation`  
Stop and ask a human before scaffolding Phase 1, 2, or 3 application/infrastructure code until `docs/adr/0003-open-source-vpn-foundation.md` is accepted and this line is updated.

## Context Pointers

- **Project scope, 8-table schema, phased roadmap, 2-dev split**: read [`.requirements/REQUIREMENTS.md`](.requirements/REQUIREMENTS.md) (Thai: [`.requirements/REQUIREMENTS.th.md`](.requirements/REQUIREMENTS.th.md)) before planning or implementing any task.
- **Domain terminology**: read [`GLOSSARY.md`](GLOSSARY.md) before naming tables, APIs, types, or docs; use canonical terms (`Device`, `VPN Peer`, `VPN Session`, `VPN Policy`) and avoid listed synonyms.
- **Architectural decisions**: read [`docs/adr/`](docs/adr/) before changing auth, MFA, SSO, or VPN engine design; follow every accepted ADR and ask a human before deviating.
- **OpenCode delegation (`psu-dot-blue`)**: load [`.agents/skills/provision-psu-models/SKILL.md`](.agents/skills/provision-psu-models/SKILL.md) before spawning OpenCode CLI workers.

## Git & Pull Request Workflow

- Activate repo hooks once per clone: `git config core.hooksPath .githooks`.
- Create a dedicated feature branch (`feat/...`, `fix/...`, `chore/...`, `docs/...`) for every task and land changes into `main` via Pull Request. Never commit or push directly to `main`, never force-push, and never run destructive resets (`git reset --hard`, `git clean -fd`).
- Before opening a PR, check for merge conflicts against `origin/main`:
  ```bash
  git fetch origin main && git merge-tree "$(git merge-base HEAD origin/main)" HEAD origin/main
  ```
  Resolve any conflicts cleanly before requesting review.
- Fill out every checkbox in [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md).

## Track Ownership & Shared Contracts

- **Track A (Dev 1)**: Portal UI, Mock OIDC/TOTP Identity Provider, `users`, `roles`, `audit_logs`, `agent_versions`.
- **Track B (Dev 2)**: OSS VPN engine evaluation/setup, WireGuard server & `VPN Policy` enforcement, `devices`, `vpn_peers`, `vpn_sessions`, Windows Client Agent, GNS3 lab.
- **Shared contracts** (`migrations/`, `contracts/`, `GLOSSARY.md`, `docs/adr/`): ask a human before making breaking or schema-level edits so the other developer's track stays intact.

## VPN & Security Invariants

- Load runtime secrets and config from `.env` files; commit only `.env.example` templates. Never commit `.env`, `*.key`, `*.pem`, `*.crt`, `privatekey`, `presharedkey`, or WireGuard `*.conf` files.
- Never log raw passwords, JWTs, TOTP secrets, or WireGuard private keys.
- Enforce TOTP MFA and `VPN Policy` checks on every production path; keep auth/policy mocks strictly inside test fixtures or the documented Phase 1 Mock IdP.

## Completion Criterion

A task is done only when all of the following hold:
1. Changes stay strictly within the active phase and respect `GLOSSARY.md` and `docs/adr/`.
2. All available linters, typechecks, and tests pass (and CI is green on the PR).
3. Merge-conflict check against `origin/main` is clean and no secrets or untracked junk are staged.

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`SobreeH/Mango_VPN_Trainee`) via the `gh` CLI, with `track:a` (Rain), `track:b` (Sobree), and `shared-contract` labels plus assignee claiming for 2-dev parallel work. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) plus `track:a` (Rain), `track:b` (Sobree), and `shared-contract` routing labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root), shared across Track A (Rain) and Track B (Sobree). See `docs/agents/domain.md`.
