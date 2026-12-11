## Summary / สรุปการเปลี่ยนแปลง

<!-- What changed and why? Include `Closes #<issue>` / แก้ไขอะไรและเพราะอะไร? ระบุ `Closes #<เลข issue>` -->

## Peer Verification (Linux & Windows) / วิธีตรวจสอบงานข้ามเครื่อง

<!-- Provide 1–2 runnable cross-platform commands (Docker Compose / npm / infra-tools) or captured verification output for Linux-hosted GNS3 / AWS steps so your partner can verify this PR regardless of OS. -->
<!-- ระบุคำสั่ง 1–2 คำสั่งที่เพื่อนอีกฝั่งรันตรวจได้ทั้งบน Windows (Docker Desktop / npm) และ Linux หรือแนบผลลัพธ์การรันสคริปต์สำหรับงาน GNS3 / AWS -->

```bash
# Example / ตัวอย่าง:
# cd apps/companion && npm test
# docker compose -f infra/docker-compose.yml --profile companion up -d --build
# docker compose -f infra/docker-compose.yml --profile tools run --rm infra-tools ./scripts/verify-policies.sh
```

## Phase & Track / เฟสและสายงาน

- **Phase**: Phase 2 / Phase 3 (Rolling Window)
- **Track**: Track A (Rain: `apps/companion/`, `theme/`) / Track B (Sobree: `infra/`, `lab/`) / Shared (`shared-contract`)

## Guardrail Checklist / รายการตรวจสอบก่อนเปิด PR

- [ ] Scope matches an unlocked phase in `AGENTS.md` and accepted ADRs (`ADR-0003`, `ADR-0004`, `ADR-0005`) *(ขอบเขตงานตรงกับเฟสที่เปิดใช้งานและ ADR ที่ตกลงกัน)*
- [ ] Edits stay strictly inside my track's allowed directories (or PR is labelled `shared-contract`) *(แก้ไขเฉพาะโฟลเดอร์ในสายงานของตัวเอง หรือติด label `shared-contract` แล้ว)*
- [ ] Terminology matches `GLOSSARY.md` (`Device`, `VPN Peer`, `Routing Peer`, `VPN Session`, `VPN Policy`, `Posture Check`, `Audit Event`, `Companion Portal`, `Admin Dashboard`) *(ใช้คำศัพท์ตรงกับ `GLOSSARY.md`)*
- [ ] Included reproducible **Peer Verification** commands/evidence above for cross-OS checking *(ระบุวิธีตรวจสอบงานในส่วน Peer Verification ด้านบนแล้ว)*
- [ ] Checked for merge conflicts against `origin/main` (clean) *(เช็ก merge conflict กับ `origin/main` แล้ว ไม่มี conflict)*
- [ ] Lint, typecheck, and tests pass (or N/A for docs-only PR) *(รัน lint, typecheck และ test ผ่านทั้งหมด)*
- [ ] No secrets, `.env` files, or private keys committed (and no upstream NetBird source forked/modified) *(ไม่มี secret/`.env`/key และไม่ได้แก้ซอร์สโค้ด NetBird)*
- [ ] Shared contracts (`contracts/`, `GLOSSARY.md`, `docs/adr/`, `AGENTS.md`, `.github/`) unchanged — or explicitly reviewed (`APPROVED`) by both Rain and Sobree *(ไม่ได้แก้ไฟล์ shared contract หรือได้รับการรีวิวจากทั้ง Rain และ Sobree แล้ว)*
