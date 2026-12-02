# 🥭 MANGO VPN

> 🌐 **Language / ภาษา**: **English** | [🇹🇭 ภาษาไทย](#ภาษาไทย)

## English

**MANGO VPN** is a Zero-Trust Role-Based WireGuard Remote Access & Policy Management System. Users never handle manual `.conf` files:

- **Web Portal** (`Rain/portal`): sign-in with a password and TOTP MFA, role-based dashboards (`ADMIN`, `STAFF`, `CUSTOMER`), and the Connect VPN UI.
- **Control Plane API** (`Sobree/api`, port `:4000`): authentication, rotating JWT sessions, one-time connect tickets, and VPN address allocation (IPAM).
- **Admin CRUD** (`Rain/admin`): management of users, devices, sessions, policies, audit logs, and agent versions.
- **Client Agent** (`Sobree/agent-windows`): generates a Curve25519 keypair in memory and brings up the WireGuard tunnel on Windows (`wireguard.exe`) or Linux (`wg-quick`).
- **Gateway Daemon** (`Sobree/vpn-daemon`, Linux): programs WireGuard peers and role-based `nftables` policies.

**Documentation:**

- [Comprehensive Project Guide](docs/en/README.md)
- [Step-by-Step Tutorial Handbook](docs/en/tutorial/README.md): Track A (local dev), Track B (two GNS3 labs: B1 Single-EC2 and B2 AWS Split-VPC), Track C (cloud VM & AWS), testing playbook, and troubleshooting
- [GNS3 Deployment Reference](docs/en/deploy/gns3.md)
- [AWS Managed Stack Deployment Reference](docs/en/deploy/aws-managed.md)

**Quick start:** `npm install`, then `npm run build`, then `npm run env:init` to create `.env`. Choose a track in the [tutorial index](docs/en/tutorial/README.md#which-track-should-i-choose): Track A (Docker-free local dev), Track B (two GNS3 mock cloud labs, B1 Single-EC2 and B2 AWS Split-VPC), or Track C (single cloud VM or managed AWS stack).

---

## ภาษาไทย

**MANGO VPN** คือระบบจัดการสิทธิ์และนโยบายการเชื่อมต่อ WireGuard ระยะไกลตามบทบาท บนแนวคิด Zero-Trust ผู้ใช้ไม่ต้องจัดการไฟล์ `.conf` เอง:

- **Web Portal** (`Rain/portal`): ล็อกอินด้วยรหัสผ่านและ TOTP MFA, แดชบอร์ดตามบทบาท (`ADMIN`, `STAFF`, `CUSTOMER`) และหน้า Connect VPN
- **Control Plane API** (`Sobree/api`, พอร์ต `:4000`): การยืนยันตัวตน, JWT Session แบบหมุนเวียน, ตั๋วเชื่อมต่อแบบใช้ครั้งเดียว และการจัดสรร IP ของ VPN (IPAM)
- **Admin CRUD** (`Rain/admin`): จัดการผู้ใช้, อุปกรณ์, เซสชัน, นโยบาย, Audit Logs และเวอร์ชันของ Agent
- **Client Agent** (`Sobree/agent-windows`): สร้างคู่กุญแจ Curve25519 ในหน่วยความจำ และเปิดอุโมงค์ WireGuard บน Windows (`wireguard.exe`) หรือ Linux (`wg-quick`)
- **Gateway Daemon** (`Sobree/vpn-daemon`, Linux): ควบคุม WireGuard Peers และนโยบาย `nftables` ตามบทบาท

**เอกสารประกอบ:**

- [คู่มือโปรเจกต์ฉบับเต็ม](docs/th/README.md)
- [คู่มือเริ่มต้นใช้งานและทดสอบระบบทีละขั้นตอน](docs/th/tutorial/README.md): Track A พัฒนาในเครื่อง, Track B สองห้องแล็บ GNS3 แยกกัน (B1 Single-EC2 และ B2 AWS Split-VPC), Track C คลาวด์ VM & AWS, คู่มือทดสอบและแก้ปัญหา
- [เอกสารอ้างอิง GNS3 (Track B1 และ B2)](docs/th/deploy/gns3.md)
- [คู่มือการพัฒนาด้วย AI](docs/th/AGENTS.md)

**เริ่มต้นใช้งาน:** รัน `npm install`, `npm run build` แล้วจึงรัน `npm run env:init` เพื่อสร้างไฟล์ `.env` เลือก Track ได้ที่[สารบัญคู่มือ](docs/th/tutorial/README.md#เลือก-track-ไหนดี): Track A (พัฒนาในเครื่องแบบไม่ใช้ Docker), Track B (สองห้องแล็บ GNS3 จำลองคลาวด์แยกกัน: B1 Single-EC2 และ B2 AWS Split-VPC) หรือ Track C (VM คลาวด์เครื่องเดียวหรือสแตก AWS แบบ Managed)

---

## Engineering & Governance (Shared)

- [AI Development & Scoping Guide (`AGENTS.md`)](AGENTS.md)
- [Domain Glossary (`GLOSSARY.md`)](GLOSSARY.md)
- [Architecture Decision Records (`docs/adr/`)](docs/adr/0001-multi-provider-vpn-architecture.md)

## Documentation Layout

```text
docs/
├── en/       # English docs: project guide, tutorial/, deploy/ (GNS3, AWS)
├── th/       # Thai docs: project guide, tutorial/, deploy/ (GNS3), AI development guide
├── adr/      # Architecture Decision Records
└── agents/   # Agent skill config: issue tracker, triage labels, domain docs
```
