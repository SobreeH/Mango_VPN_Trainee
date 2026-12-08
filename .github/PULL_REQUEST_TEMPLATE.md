## Summary

<!-- What changed and why? -->

## Phase & Track

- **Phase**: Phase 0 / Phase 1 / Phase 2 / Phase 3
- **Track**: Track A (Rain: `apps/companion/`, `theme/`) / Track B (Sobree: `infra/`, `lab/`) / Shared

## Guardrail Checklist

- [ ] Scope matches the active phase in `AGENTS.md` and `docs/adr/0003-open-source-vpn-foundation.md`
- [ ] Edits stay strictly inside my track's allowed directories (or PR is labelled `shared-contract`)
- [ ] Terminology matches `GLOSSARY.md` and changes respect accepted ADRs in `docs/adr/`
- [ ] Checked for merge conflicts against `origin/main` (clean)
- [ ] Lint, typecheck, and tests pass (or N/A for docs-only PR)
- [ ] No secrets, `.env` files, or private keys committed (and no upstream NetBird source forked/modified)
- [ ] Shared contracts (`contracts/`, `GLOSSARY.md`, `docs/adr/`, `.github/`) unchanged — or explicitly reviewed by both Rain and Sobree
