---
name: mango-autopilot
description: >-
  Drives MANGO VPN development semi-autonomously across GitHub Issues and PRs for
  Track A (Rain, Windows) and Track B (Sobree, Linux). Use when the user invokes
  /mango-autopilot or asks to work the next ticket, drain the track queue, audit
  partner PRs, update Phase Maps, or create/reopen issues toward project completion.
---

# MANGO VPN Semi-Autonomous Autopilot (`/mango-autopilot`)

Drives the active developer's track (`track:a` for `@Muhammadfarid09` Rain, `track:b` for `@SobreeH` Sobree) semi-autonomously across GitHub Issues and Pull Requests until the track's `ready-for-agent` queue is empty or reaches a human checkpoint.

Compatible with **Gemini Antigravity**, **Zed**, **Claude Code**, and **OpenCode** on both **Linux** and **Windows**.

## Modes

- **Default (`Continuous Track Drain`)**: Audits partner `needs-peer-check` PRs first, then executes consecutive unblocked `ready-for-agent` tickets on the active developer's track — delegating each ticket to a **fresh subagent** (Zed `spawn_agent`, Antigravity `run_workflow` / subagent, or Claude Task agent) so context never bloats — stopping only when the track's `ready-for-agent` frontier is empty or hits a Human Checkpoint.
- **Single-Step (`--once` / "do one ticket")**: Completes at most one ticket (after clearing any `needs-peer-check` PRs) and stops with a brief summary.

---

## Step 0 — Activate Hooks & Query the Live Frontier

Run the cross-platform Python frontier inspector (`python3` on Linux, `python` or `python3` on Windows):

```bash
git config core.hooksPath .githooks
python3 .agents/skills/mango-autopilot/scripts/frontier.py
# Machine-readable JSON (for Antigravity run_workflow or scripted orchestration):
python3 .agents/skills/mango-autopilot/scripts/frontier.py --json
```

Confirm your identity and strict directory boundary from `AGENTS.md`:
- `@Muhammadfarid09` (Rain, `track:a`) → **ONLY** edit `apps/companion/**` and `theme/**`.
- `@SobreeH` (Sobree, `track:b`) → **ONLY** edit `infra/**` and `lab/**`.
- Shared paths (`contracts/**`, `GLOSSARY.md`, `docs/adr/**`, `docs/capstone/**`, `README.md`, `AGENTS.md`, `.github/**`) require `shared-contract` + partner review.

---

## Step 1 — Peer-Check Queue First (`needs-peer-check`)

Before starting new feature work, inspect every partner PR returned under `peer_check_prs`:

1. Read the PR body and diff (`gh pr view <pr> --json title,body,state,mergedAt,files` and `gh pr diff <pr>`).
2. Run the PR's **`Peer Verification (Linux & Windows)`** commands locally:
   - On Windows reviewing `infra/`: use `docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/<script>.sh`.
   - Reviewing `apps/companion/`: run `cd apps/companion && npm ci && npm run lint && npm run typecheck && npm test && npm run build` (or `docker compose -f infra/docker-compose.yml --profile companion up -d --build`).
3. **If verification passes**:
   - Open PR → `gh pr review <pr> --approve --body "Verified via Peer Verification commands on <Linux|Windows>."`
   - Already-merged PR → `gh pr review <pr> --comment --body "Post-merge async peer check passed on <Linux|Windows>."` (`.github/workflows/peer-review.yml` automatically removes `needs-peer-check`; if reviewing via CLI where workflow skipped, also run `gh pr edit <pr> --remove-label needs-peer-check`).
4. **If verification fails**:
   - Open PR → `gh pr review <pr> --request-changes --body "<exact failing command & error>"`.
   - Merged PR → follow **Step 4B (Reopening Closed Issues)** on the linked `Closes #<issue>` ticket (or create a regression child ticket if net-new) without editing the partner's forbidden directories yourself!

---

## Step 2 — Execute One `ready-for-agent` Frontier Ticket (Fresh Subagent Per Ticket)

Pick `next_ticket` from `frontier.py --json`.

- **Pause immediately** if `next_ticket` is `null`, or if the ticket carries `ready-for-human` / `needs-info`, or if it is a `shared-contract` ticket you were not authorized to edit.
- When running **Continuous Track Drain** across multiple tickets:
  - **Gemini Antigravity**: Orchestrate via `run_workflow` (looping `frontier.py --json` and spawning a fresh `agent(...)` per ticket) or sequential subagents so each ticket starts with a clean context window.
  - **Zed / Claude Code**: Delegate each self-contained ticket implementation/test pass via `spawn_agent` / subagent, coordinating git/PR/tracker transitions from the parent session.

For each ticket `<N>`:

1. **Claim & Post Start Plan Comment** (first write before touching code):
   ```bash
   gh issue edit <N> --add-assignee @me
   gh issue comment <N> --body "### Start / Implementation Plan
   - Branch: \`feat/<N>-<short-slug>\`
   - Planned files (within track boundary): ...
   - Validation commands: ..."
   ```
2. **Branch from Latest `origin/main`**:
   ```bash
   git fetch origin main && git checkout -b feat/<N>-<short-slug> origin/main
   ```
   Never commit/push to `main`, never force-push, and never log secrets/tokens/keys.
3. **Implement & Validate Locally**:
   - Consult `GLOSSARY.md`, `contracts/netbird-integration.md`, and `docs/adr/0003..0005`.
   - Mark any new `.sh` / `.py` scripts executable in git (`git add --chmod=+x <script>`).
   - Run all applicable local checks (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build` for Track A; `bash -n`, `shellcheck`, `docker compose config`, `terraform fmt/validate` for Track B).
   - **3-Strike Failure Breaker**: If local validation or CI fails after **3 focused fix attempts**, post diagnostics on `#<N>`, run `gh issue edit <N> --remove-label ready-for-agent --add-label needs-info`, and **STOP** for human guidance.
4. **Verify Zero Merge Conflicts & Open PR**:
   ```bash
   git fetch origin main
   git push -u origin feat/<N>-<short-slug>
   ```
   Open a PR targeting `main` with `Closes #<N>`, your track label (`track:a` or `track:b`, plus `shared-contract` if applicable), every checklist box verified, and exact **Peer Verification (Linux & Windows)** commands.
5. **Wait for CI & Merge (Track-Local Only)**:
   - Poll PR checks (`Hygiene, Secret & Track Guardrails`, `Companion App CI`, `Infra & Lab CI`, `Full-Stack Integration Smoke`, `Partner Review & Async Audit Gate`).
   - **If `shared-contract` PR**: **PAUSE** after technical CI turns green and present a Checkpoint Brief so the partner can submit an `APPROVED` review.
   - **If track-local PR** and all 5 checks pass: merge via `gh pr merge <PR> --squash` and pull `origin/main` locally (`git checkout main && git pull --ff-only origin main`).

---

## Step 3 — Update Issue & Parent Phase Map After Merge

Every completed ticket **must** leave the tracker accurate for both humans and future agent runs:

1. **Post Resolution & Verification Summary on `#<N>`** (before or immediately after merge closes `#<N>`):
   ```bash
   gh issue comment <N> --body "### Completed via PR #<PR>
   - Summary: <1–2 lines>
   - Verification run: \`<exact commands passed>\`"
   ```
2. **Append Context Pointer to Parent Phase Map (`#105`, `#116`, or `#127`)**:
   - Read `parent_map` (`gh issue view <MAP> --json body --jq .body`).
   - Append `- [<Ticket Title>](<Issue URL>): Merged via PR #<PR> — <one-line gist>.` under `## Decisions so far` using `gh issue edit <MAP> --body ...`.
   - If **all** child issues of `<MAP>` are now `CLOSED`, post a closing summary on `<MAP>` and run `gh issue close <MAP>`.

---

## Step 4 — Dynamic Issue Creation & Closed-Issue Reopening Rules

Agents actively maintain the task graph as reality evolves, subject to strict anti-gold-plating brakes:

### 4A. When to Create a New Issue (`gh issue create`)
Allowed **only** for:
1. **Bugs / Regressions** discovered during implementation, CI, or peer verification.
2. **Missing Prerequisites** required to satisfy an existing ticket's acceptance criteria.
3. **Cross-Track / Contract Requests**: If `track:a` needs an `infra/` or `contracts/` change (or `track:b` needs an `apps/companion/` change), **never edit the partner's files** — file a clear child issue under the active Phase Map labelled with the partner's track (`track:a`, `track:b`, or `shared-contract`) + `ready-for-agent`, and link native blocking (`repos/<owner>/<repo>/issues/<blocked>/dependencies/blocked_by`).
4. **Ticket Splitting**: Splitting a ticket exceeding one clean PR/session into 2 focused child tickets.

**Forbidden**: Never create issues for speculative features or scope outside Phases 2–4.

### 4B. When & How to Reopen a Closed Issue (`gh issue reopen`)
If peer verification, CI, or E2E testing (`#110`, `#124`, `#129`) proves that a previously closed issue `#<OLD>` regressed or failed its acceptance criteria:

1. Check `reopen_count` on `#<OLD>` (`gh api graphql` `REOPENED_EVENT` count or reopen comments):
   - **2-Reopen Cap**: If `#<OLD>` has already been reopened **2 times**, do **not** auto-loop a 3rd time — reopen it with `ready-for-human` + `needs-info` and pause for human review.
2. Otherwise:
   - Reopen `#<OLD>`: `gh issue reopen <OLD>`
   - Ensure `ready-for-agent` is applied (and if `#<OLD>` belongs to the partner's track, clear stale assignees so the partner's `/mango-autopilot` picks it up).
   - Post a structured comment:
     ```markdown
     ### Reopened — Verification Regression
     - **Observed failure**: <exact error / failing check>
     - **Reproduction command**: `<command>`
     - **Expected behavior**: <acceptance criterion that failed>
     ```
   - If `#<OLD>`'s parent Phase Map (`#105`, `#116`, or `#127`) was already closed, **reopen the parent Phase Map too** (`gh issue reopen <MAP>`) so the tracker never reports a broken phase as complete.

---

## Step 5 — Loop or Emit Human Checkpoint Brief

- In **Continuous Track Drain** mode (default), re-run `python3 .agents/skills/mango-autopilot/scripts/frontier.py --json` after each merged ticket and continue while `ready_frontier` (or `peer_check_prs`) has actionable items.
- When stopping (queue empty, `--once`, `shared-contract` waiting on approval, `ready-for-human` gate reached, or 3-strike `needs-info`), output a crisp **Human Checkpoint Brief**:
  - **Completed in this run**: merged PRs & closed issues
  - **Tracker mutations**: any newly created or reopened issues + updated Phase Maps
  - **Why autopilot paused**: exact human checkpoint (`#110`, `#126`, `#124`, `#134`, or `shared-contract` PR URL) and the 1–3 actions needed from the human
