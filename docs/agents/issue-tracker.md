# Issue tracker: GitHub

Issues and specs for this repo live as GitHub issues (`SobreeH/Mango_VPN_Trainee`). Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh issue create --blocked-by <n>,<n> ...` or `gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Count open blockers**: `gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by` (open blockers only; 0 means startable). `gh issue view <n> --json blockedBy` also lists closed blockers, so filter it: `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: post the explanation with `gh issue comment <number> --body "..."`, then `gh issue close <number>`. On an already-closed issue, `gh issue close --comment` drops the comment and still exits 0.

Infer the repo from `git remote -v`; `gh` does this automatically when run inside a clone.

File issues only into the user's own repo. Never file into `mattpocock/skills` (the repo these skills come from) unless the user owns it. In a fork, `gh` can default to the upstream parent, so before the first `gh issue create` of a session, check the target with `gh repo view --json nameWithOwner` and confirm it with the user if it is not their repo.

## Two-dev coordination (Rain & Sobree)

Two developers work in parallel on this repo. Keep work isolated and visible through labels, assignees, and native dependencies:

- **Track labels**: tag every created or triaged issue with its ownership label:
  - `track:a` — **Rain** (`@Muhammadfarid09`, Track A): `apps/companion/` (Next.js Companion Portal UI + API + 30s `vpn_sessions` poller & Postgres migrations) and `theme/` (company design tokens, logo, `theme.css`).
  - `track:b` — **Sobree** (`@SobreeH`, Track B): `infra/` (Docker Compose for `netbird-server`, `dashboard`, `nginx`, `postgres`; Nginx routing; NetBird Dex/TOTP, `VPN Policy`, and `nb_version_check` config) and `lab/` (Phase 2 GNS3 lab & Windows VPN Client verification).
  - `shared-contract` — add alongside the track label whenever an issue touches `contracts/`, `GLOSSARY.md`, `docs/adr/`, or `.github/`.
- **Filter your queue**: `gh issue list --state open --label track:a` (Rain) or `--label track:b` (Sobree).
- **Claim before coding**: check that the issue has no existing assignee, then run `gh issue edit <number> --add-assignee @me` as the first write before starting implementation so the other developer (and their agent) never picks up the same ticket.
- **Cross-track dependencies & Rolling Phase Window**:
  - Whenever a `track:a` ticket depends on a `track:b` schema/API/contract (or vice versa), link it with `--blocked-by <n>` so neither developer starts unready work.
  - **Rolling Phase Window**: Phase `N+1` tickets depend on Phase `N+1`'s upfront `shared-contract` foundation ticket — **never** on the other track's Phase `N` coding tickets or on Phase `N`'s joint E2E milestone (`#110`, `#124`). Joint E2E tickets gate closing the Phase `N` Map only.
- **Branch, Merge & Async Peer Cross-Check (Option A)**:
  - Work on a dedicated feature branch (`feat/...`, `fix/...`, `chore/...`, `docs/...`) and link the PR with `Closes #<number>`.
  - **Track-local PRs** (`track:a` only or `track:b` only) merge as soon as all required CI checks pass without waiting on human turnaround. `.github/workflows/peer-review.yml` automatically requests review from the partner and adds `needs-peer-check` so the partner audits the PR asynchronously (submitting `APPROVED` pre-merge or a `COMMENT` review post-merge clears `needs-peer-check`).
  - **`shared-contract` PRs** (touching `contracts/`, `GLOSSARY.md`, `docs/adr/`, `docs/agents/`, `AGENTS.md`, `.github/`, `.githooks/`, or both tracks) fail the `Partner Review & Async Audit Gate` CI check until the partner submits an `APPROVED` review.
  - Every PR must fill out the **Peer Verification** commands/evidence block so Sobree (Linux) and Rain (Windows) can verify each other's changes cleanly (using `docker compose --profile tools run --rm infra-tools ...` for `infra/scripts/*` on Windows Docker Desktop).

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents:

- **Read a PR**: `gh pr view <number>`, then `gh pr view <number> --comments` (off a TTY, `--comments` prints only the comments, not the body), and `gh pr diff <number>` for the diff.
- **List external PRs for triage**: `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comment / label / close**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either: resolve with `gh pr view 42` and fall back to `gh issue view 42`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue with the appropriate track label (`track:a` for Rain, `track:b` for Sobree, plus `shared-contract` if applicable).

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `gh issue create --label wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`) plus the track label (`track:a` or `track:b`, and `shared-contract` if applicable). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: see **Blocking** under Conventions.
- **Frontier query**: list the map's open children (`gh issue list --state open`, scoped to the map's sub-issues / task list and filtered by the driving dev's track label, `track:a` for Rain or `track:b` for Sobree), drop any with an open blocker (see **Count open blockers**, or an open issue in the `Blocked by` line) or an assignee; first in map order wins.
- **Frontier**: run `python3 .agents/skills/mango-autopilot/scripts/frontier.py` (works on Windows and Linux) or use the raw `gh` query below to list open, unblocked, unassigned `ready-for-agent` tickets on your track alongside any partner `needs-peer-check` PRs.
- **Claim**: `gh issue edit <n> --add-assignee @me`, followed immediately by a structured **Start / Implementation Plan** comment (`gh issue comment <n> --body "..."`).
- **Resolve**: link the PR with `Closes #<n>`, post a **Completed & Verification Summary** comment on `<n>`, append `- [<Title>](<URL>): Merged via PR #<PR> — <gist>.` to the parent Phase Map's `## Decisions so far`, and close the Phase Map once all its child issues are closed.
- **Create follow-up / cross-track tickets**: allowed strictly for discovered bugs, missing acceptance prerequisites, cross-track/`shared-contract` requests (never edit forbidden partner paths), or splitting >1-session tickets. Attach to the active Phase Map (`--parent` / sub-issue) and wire native `dependencies/blocked_by` edges.
- **Reopen closed tickets on regression**: run `gh issue reopen <n>` (and `gh issue reopen <parent-map>` if the parent Phase Map was already closed) whenever peer verification or E2E testing proves an acceptance criterion failed; post exact reproduction commands, apply `ready-for-agent` (clearing stale assignees if returning to the partner's track), and cap automatic reopens at **2 per issue** before escalating to `ready-for-human` + `needs-info`.
