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
| `track:a`         | Rain   | Track A (Dev 1): Portal UI, Mock OIDC/TOTP Identity Provider, `users`, `roles`, `audit_logs`, `agent_versions`       |
| `track:b`         | Sobree | Track B (Dev 2): OSS VPN engine, WireGuard server & `VPN Policy` enforcement, `devices`, `vpn_peers`, `vpn_sessions`, Windows Client Agent, GNS3 lab |
| `shared-contract` | Both   | Touches `migrations/`, `contracts/`, `GLOSSARY.md`, or `docs/adr/` — requires review from both Rain and Sobree       |
