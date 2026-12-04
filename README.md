# 🥭 MANGO VPN

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](#ภาษาไทย)

## English

**MANGO VPN v2** is a Zero-Trust Role-Based Remote Access & Policy Management System built on **Headscale** and official **Tailscale** clients (see [ADR 0002](docs/adr/0002-headscale-control-plane.md)). Users enroll devices with short-lived, role-tagged Pre-Auth Keys — no manual `.conf` files required:

- **Web Portal** (`Rain/portal`): sign-in with password and TOTP MFA, role-based dashboards (`ADMIN`, `STAFF`, `CUSTOMER`), **Connect with Tailscale** flow, **Nodes** & **Pre-Auth Keys** management, **HuJSON ACL Policy Editor**, **Users**, **Audit Logs**, and live Admin **Analytics**.
- **Auth / BFF Control Plane API** (`Sobree/api`, port `:4000`): Fastify + Prisma + PostgreSQL 16 authentication, pluggable `UserDirectoryAdapter` (`local_prisma` / `external_db`), TOTP MFA, rotating JWT sessions, and Headscale REST API v1 orchestration (1:1 user mapping and `tag:admin`, `tag:staff`, `tag:customer` Pre-Auth Keys).
- **Admin Governance** (`Rain/admin`): management of users, Headscale nodes, pre-auth keys, ACL policies, audit logs, and analytics.
- **Headscale Control Plane** (`deploy/headscale`, SQLite + database-backed ACL policy): self-hosted Tailscale coordination server for official **Tailscale** clients across Windows, macOS, Linux, iOS, and Android.

**Documentation:**

- [ADR 0002: Headscale Control Plane & Official Tailscale Client Architecture](docs/adr/0002-headscale-control-plane.md)
- [Comprehensive Project Guide](docs/en/README.md)
- [Step-by-Step Tutorial Handbook](docs/en/tutorial/README.md)
- [GNS3 Deployment Reference](docs/en/deploy/gns3.md)

**Quick start:** `npm install`, then `npm run build`, then `npm run env:init` to create `.env`.

---

## ภาษาไทย

**MANGO VPN v2** คือระบบจัดการการเข้าถึงระยะไกลแบบ Zero-Trust ตามบทบาท (RBAC) ที่ทำงานบน **Headscale** ร่วมกับแอป **Tailscale** อย่างเป็นทางการ (ดู [ADR 0002](docs/adr/0002-headscale-control-plane.md)) ผู้ใช้เชื่อมต่ออุปกรณ์ด้วย Pre-Auth Key อายุสั้นที่ผูก Role Tag โดยไม่ต้องจัดการไฟล์ `.conf` เอง:

- **Web Portal** (`Rain/portal`): ล็อกอินด้วยรหัสผ่านและ TOTP MFA, แดชบอร์ดตามบทบาท (`ADMIN`, `STAFF`, `CUSTOMER`), หน้า **Connect with Tailscale**, จัดการ **Nodes** และ **Pre-Auth Keys**, ตัวแก้ไข **HuJSON ACL Policy**, จัดการผู้ใช้, **Audit Logs** และแท็บ **Analytics** สำหรับผู้ดูแลระบบแบบเรียลไทม์
- **Auth / BFF Control Plane API** (`Sobree/api`, พอร์ต `:4000`): Fastify + Prisma + PostgreSQL 16 สำหรับยืนยันตัวตน, `UserDirectoryAdapter` แบบเสียบเปลี่ยนได้ (`local_prisma` / `external_db`), TOTP MFA, JWT Session แบบหมุนเวียน และเชื่อมต่อ Headscale REST API v1 (จับคู่ผู้ใช้ 1:1 และออก Pre-Auth Key พร้อม `tag:admin`, `tag:staff`, `tag:customer`)
- **Admin Governance** (`Rain/admin`): จัดการผู้ใช้, Headscale Nodes, Pre-Auth Keys, นโยบาย ACL, Audit Logs และ Analytics
- **Headscale Control Plane** (`deploy/headscale`, SQLite + database-backed ACL policy): เซิร์ฟเวอร์ประสานงาน Tailscale แบบโฮสต์เองสำหรับแอป **Tailscale** อย่างเป็นทางการบน Windows, macOS, Linux, iOS และ Android

**เอกสารประกอบ:**

- [ADR 0002: สถาปัตยกรรม Headscale Control Plane และแอป Tailscale อย่างเป็นทางการ](docs/adr/0002-headscale-control-plane.md)
- [คู่มือโปรเจกต์ฉบับเต็ม](docs/th/README.md)
- [คู่มือเริ่มต้นใช้งานและทดสอบระบบทีละขั้นตอน](docs/th/tutorial/README.md)
- [เอกสารอ้างอิง GNS3](docs/th/deploy/gns3.md)
- [คู่มือการพัฒนาด้วย AI](docs/th/AGENTS.md)

**เริ่มต้นใช้งาน:** รัน `npm install`, `npm run build` แล้วจึงรัน `npm run env:init` เพื่อสร้างไฟล์ `.env`

---

## Engineering & Governance (Shared)

- [AI Development & Scoping Guide (`AGENTS.md`)](AGENTS.md)
- [Domain Glossary (`GLOSSARY.md`)](GLOSSARY.md)
- [Architecture Decision Records (`docs/adr/`)](docs/adr/0002-headscale-control-plane.md)

## Documentation Layout

```text
docs/
├── en/       # English docs: project guide, tutorial/, deploy/
├── th/       # Thai docs: project guide, tutorial/, deploy/, AI development guide
├── adr/      # Architecture Decision Records
└── agents/   # Agent skill config: issue tracker, triage labels, domain docs
```
