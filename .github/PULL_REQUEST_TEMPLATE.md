## Summary / สรุปการเปลี่ยนแปลง

<!-- What changed and why? / แก้ไขอะไรและเพราะอะไร? -->

## Phase & Track / เฟสและสายงาน

- **Phase**: Phase 0 / Phase 1 / Phase 2 / Phase 3
- **Track**: Track A (Rain: `apps/companion/`, `theme/`) / Track B (Sobree: `infra/`, `lab/`) / Shared

## Guardrail Checklist / รายการตรวจสอบก่อนเปิด PR

- [ ] Scope matches the active phase in `AGENTS.md` and `docs/adr/0003-open-source-vpn-foundation.md` *(ขอบเขตงานตรงกับเฟสปัจจุบันและ ADR-0003)*
- [ ] Edits stay strictly inside my track's allowed directories (or PR is labelled `shared-contract`) *(แก้ไขเฉพาะโฟลเดอร์ในสายงานของตัวเอง หรือติด label `shared-contract` แล้ว)*
- [ ] Terminology matches `GLOSSARY.md` and changes respect accepted ADRs in `docs/adr/` *(ใช้คำศัพท์ตรงกับ `GLOSSARY.md` และไม่ขัดกับ ADR)*
- [ ] Checked for merge conflicts against `origin/main` (clean) *(เช็ก merge conflict กับ `origin/main` แล้ว ไม่มี conflict)*
- [ ] Lint, typecheck, and tests pass (or N/A for docs-only PR) *(รัน lint, typecheck และ test ผ่านทั้งหมด)*
- [ ] No secrets, `.env` files, or private keys committed (and no upstream NetBird source forked/modified) *(ไม่มี secret/`.env`/key และไม่ได้แก้ซอร์สโค้ด NetBird)*
- [ ] Shared contracts (`contracts/`, `GLOSSARY.md`, `docs/adr/`, `.github/`) unchanged — or explicitly reviewed by both Rain and Sobree *(ไม่ได้แก้ไฟล์ shared contract หรือได้รับการรีวิวจากทั้ง Rain และ Sobree แล้ว)*
