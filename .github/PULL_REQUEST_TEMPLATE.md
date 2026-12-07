## Summary

<!-- What changed and why? -->

## Phase & Track

- **Phase**: Phase 0 / Phase 1 / Phase 2 / Phase 3
- **Track**: Track A (Portal / Auth / Admin) / Track B (VPN / Policies / Lab) / Shared

## Guardrail Checklist

- [ ] Scope matches the active phase in `AGENTS.md` and `.requirements/REQUIREMENTS.md`
- [ ] Terminology matches `GLOSSARY.md` and changes respect accepted ADRs in `docs/adr/`
- [ ] Checked for merge conflicts against `origin/main` (clean)
- [ ] Lint, typecheck, and tests pass (or N/A for docs-only PR)
- [ ] No secrets, `.env` files, or private keys committed
- [ ] Shared contracts (`migrations/`, `contracts/`, `GLOSSARY.md`, `docs/adr/`) unchanged — or explicitly reviewed by both developers
