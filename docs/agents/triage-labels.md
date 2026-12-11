# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

Edit the "Label in our tracker" column to match whatever vocabulary you actually use.

## Ownership & coordination labels (2-dev split)

Apply these orthogonal labels alongside the triage role so Rain and Sobree can work in parallel without colliding:

| Label             | Owner  | Scope                                                                                                                |
| ----------------- | ------ | -------------------------------------------------------------------------------------------------------------------- |
| `track:a`         | Rain   | Track A (`@Muhammadfarid09`): `apps/companion/` (Companion Portal UI + API + `vpn_sessions` poller/DB) & `theme/`    |
| `track:b`         | Sobree | Track B (`@SobreeH`): `infra/` (NetBird Docker stack, Nginx routing, Dex/TOTP, `VPN Policy`, `Posture Check`, AWS) & `lab/` |
| `shared-contract` | Both   | Touches `contracts/`, `GLOSSARY.md`, `docs/adr/`, `AGENTS.md`, or `.github/` — requires `APPROVED` review from both Rain and Sobree |
| `needs-peer-check`| Partner| Track-local PR (open or already merged) awaiting asynchronous cross-check from the partner developer                 |
