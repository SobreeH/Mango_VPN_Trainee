# 🥭 MANGO VPN

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](#ภาษาไทย)

## English

**MANGO VPN** is a WireGuard-first Zero-Trust Remote Access & Policy Management System with pluggable `WIREGUARD`, `FORTINET`, and `CISCO` providers. Users never handle manual `.conf` files:

- **Web Portal** (`Rain/portal`): sign-in with a password and TOTP MFA, role-based dashboards (`ADMIN`, `STAFF`, `CUSTOMER`), the Connect VPN UI, and a live Admin **Analytics** tab (PR #65).
- **Control Plane API** (`Sobree/api`, port `:4000`): authentication, rotating JWT sessions, one-time connect tickets, and VPN address allocation (IPAM).
- **Admin CRUD** (`Rain/admin`): management of users, devices, sessions, policies, audit logs, and agent versions.
- **Client Agent** (`Sobree/agent-windows`): uses a pluggable `TunnelRunner` for WireGuard (`wireguard.exe` / `wg-quick`), Fortinet, or Cisco tunnels.
- **Gateway Daemon** (`Sobree/vpn-daemon`, Linux): dispatches gateway enforcement through provider drivers; the WireGuard driver programs peers and role-based `nftables` policies.

**Documentation:**

- [Comprehensive Project Guide](docs/en/README.md)
- [Step-by-Step Tutorial Handbook](docs/en/tutorial/README.md): Track A (local dev), Track B (GNS3 mock cloud lab: `Mango-VPN-TrackB`), Track C (single cloud VM), testing playbook, and troubleshooting
- [GNS3 Deployment Reference](docs/en/deploy/gns3.md)

**Quick start:** `npm install`, then `npm run build`, then `npm run env:init` to create `.env`. Choose a track in the [tutorial index](docs/en/tutorial/README.md#which-track-should-i-choose): Track A (Docker-free local dev), Track B (GNS3 mock cloud lab: `Mango-VPN-TrackB`), or Track C (single cloud VM).

---

## ภาษาไทย

**MANGO VPN** คือระบบจัดการการเข้าถึงระยะไกลแบบ Zero-Trust ที่ให้ WireGuard เป็นผู้ให้บริการหลักและรองรับผู้ให้บริการแบบ pluggable ได้แก่ `WIREGUARD`, `FORTINET` และ `CISCO` ผู้ใช้ไม่ต้องจัดการไฟล์ `.conf` เอง:

- **Web Portal** (`Rain/portal`): ล็อกอินด้วยรหัสผ่านและ TOTP MFA, แดชบอร์ดตามบทบาท (`ADMIN`, `STAFF`, `CUSTOMER`), หน้า Connect VPN และแท็บ **Analytics** สำหรับผู้ดูแลระบบแบบเรียลไทม์
- **Control Plane API** (`Sobree/api`, พอร์ต `:4000`): การยืนยันตัวตน, JWT Session แบบหมุนเวียน, ตั๋วเชื่อมต่อแบบใช้ครั้งเดียว และการจัดสรร IP ของ VPN (IPAM)
- **Admin CRUD** (`Rain/admin`): จัดการผู้ใช้, อุปกรณ์, เซสชัน, นโยบาย, Audit Logs และเวอร์ชันของ Agent
- **Client Agent** (`Sobree/agent-windows`): ใช้ `TunnelRunner` ที่เลือกได้สำหรับ WireGuard (`wireguard.exe` / `wg-quick`), Fortinet หรือ Cisco
- **Gateway Daemon** (`Sobree/vpn-daemon`, Linux): ส่งต่อการบังคับใช้นโยบายผ่าน provider driver; WireGuard driver ควบคุม peers และนโยบาย `nftables` ตามบทบาท

**เอกสารประกอบ:**

- [คู่มือโปรเจกต์ฉบับเต็ม](docs/th/README.md)
- [คู่มือเริ่มต้นใช้งานและทดสอบระบบทีละขั้นตอน](docs/th/tutorial/README.md): Track A พัฒนาในเครื่อง, Track B ห้องแล็บ GNS3 จำลองคลาวด์ (`Mango-VPN-TrackB`), Track C คลาวด์ VM, คู่มือทดสอบและแก้ปัญหา
- [เอกสารอ้างอิง GNS3 (Track B)](docs/th/deploy/gns3.md)
- [คู่มือการพัฒนาด้วย AI](docs/th/AGENTS.md)

**เริ่มต้นใช้งาน:** รัน `npm install`, `npm run build` แล้วจึงรัน `npm run env:init` เพื่อสร้างไฟล์ `.env` เลือก Track ได้ที่[สารบัญคู่มือ](docs/th/tutorial/README.md#เลือก-track-ไหนดี): Track A (พัฒนาในเครื่องแบบไม่ใช้ Docker), Track B (ห้องแล็บ GNS3 จำลองคลาวด์: `Mango-VPN-TrackB`) หรือ Track C (VM คลาวด์เครื่องเดียว)

---

## Engineering & Governance (Shared)

- [AI Development & Scoping Guide (`AGENTS.md`)](AGENTS.md)
- [Domain Glossary (`GLOSSARY.md`)](GLOSSARY.md)
- [Architecture Decision Records (`docs/adr/`)](docs/adr/0001-multi-provider-vpn-architecture.md)

## Documentation Layout

```text
docs/
├── en/       # English docs: project guide, tutorial/, deploy/ (GNS3)
├── th/       # Thai docs: project guide, tutorial/, deploy/ (GNS3), AI development guide
├── adr/      # Architecture Decision Records
└── agents/   # Agent skill config: issue tracker, triage labels, domain docs
```
