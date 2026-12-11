# MANGO VPN — สรุปความต้องการและแผนการพัฒนาโปรเจกต์

> **กลุ่มเป้าหมาย**: ทีมพัฒนา (นักพัฒนา 2 คน โดยใช้ AI ช่วยในการพัฒนา)  
> **Repository**: Monorepo เดียว (`Mango_VPN_Trainee`)  
> **ระบบปฏิบัติการฝั่ง Client (v1)**: Windows 10/11 เท่านั้น  
> **แผนภาพต้นฉบับ (Source Diagrams)**:
> - [1796628906418.jpg](./1796628906418.jpg) — ภาพรวมระบบ MANGO VPN
> - [1796628906417.jpg](./1796628906417.jpg) — ขั้นตอนการใช้งานจริงและตัวอย่างหน้าจอ Portal
> - [1796628906411.jpg](./1796628906411.jpg) — รูปแบบการทำงานของระบบยืนยันตัวตน JWT + MFA
> - [1796628906420.jpg](./1796628906420.jpg) — โครงสร้างฐานข้อมูล (8 ตาราง)
>
> **เอกสารที่เกี่ยวข้อง**:
> - [ฉบับภาษาอังกฤษ (REQUIREMENTS.md)](./REQUIREMENTS.md)
> - [คำศัพท์เฉพาะของระบบ (GLOSSARY.md)](../GLOSSARY.md)
> - [ADR-0001: การใช้ TOTP Authenticator แทน SMS OTP](../docs/adr/0001-totp-mfa-over-sms.md)
> - [ADR-0002: การทำ Mock Identity Provider (ถูกแทนที่โดย ADR-0003)](../docs/adr/0002-mock-idp-for-future-sso.md)
> - [ADR-0003: เลือกใช้ NetBird Self-Hosted + Option B1 (Accepted)](../docs/adr/0003-open-source-vpn-foundation.md)
> - [ADR-0004: สถาปัตยกรรม GNS3 Lab สำหรับ Phase 2 — HTTPS Control Plane, Internal PKI และ Routing Peer (Accepted)](../docs/adr/0004-phase2-gns3-lab-architecture.md)
> - [ADR-0005: สถาปัตยกรรม AWS Cloud สำหรับ Phase 3, การสลับ OIDC SSO และขอบเขต Posture Check / Audit Event (Accepted)](../docs/adr/0005-phase3-aws-and-sso-architecture.md)
> - [Shared Integration Contract](../contracts/netbird-integration.md)

> **อัปเดตผล Phase 0 (Accepted 2026-12-08)**: ตาม [ADR-0003](../docs/adr/0003-open-source-vpn-foundation.md) ทีมเลือกใช้ **NetBird Self-Hosted + Option B1** (Next.js App Router + PostgreSQL สำหรับ `apps/companion/` และ Nginx CSS Theme Overlay ใน `theme/`) โดยแบ่งงานใหม่เป็น **Track A (Rain)**: `apps/companion/` + `theme/` และ **Track B (Sobree)**: `infra/` + `lab/` หากข้อความเดิมด้านล่างกล่าวถึงการสร้าง Mock IdP เองหรือ Headscale ให้ยึดตาม **ADR-0003** และ **REQUIREMENTS.md** เป็นหลัก

---

## 1. ภาพรวมระบบ (System Overview)

**MANGO VPN** คือระบบจัดการ WireGuard VPN แบบ Self-hosted ที่ให้ผู้ใช้งานยืนยันตัวตนด้วย **JWT + TOTP MFA** กำหนดสิทธิ์การเข้าถึงเครือข่ายผ่าน **VPN Policy** บันทึกประวัติการเชื่อมต่อทุกครั้งใน **VPN Session** และเชื่อมต่อเครื่อง Windows เข้าสู่เครือข่ายภายใน (Private Network) อย่างปลอดภัย

```mermaid
flowchart TD
    Portal["MANGO VPN Portal\n(Web Dashboard / Auth / จัดการผู้ใช้และแอดมิน)"]
    API["VPN Management API + Mock OIDC/TOTP IdP\n(Session / Device / VPN Config / Policy / Audit)"]
    Agent["Client Agent\n(Windows 10/11 Service หรือ OSS Windows Client)"]
    WG["VPN Server\n(WireGuard / OSS VPN Engine)"]
    Net["Private Network\n(Internal Servers / Database / Applications)"]

    Portal -- "HTTPS + JWT API" --> API
    API <--> Agent
    API <--> WG
    Agent -- "Encrypted WireGuard Tunnel" --> WG
    WG --> Net
```

### องค์ประกอบหลักของระบบ
1. **MANGO VPN Portal (Web)**: หน้าเว็บสำหรับผู้ใช้งานทั่วไป (Login, ยืนยัน MFA, ดูสถานะการเชื่อมต่อและ VPN IP) และหน้า Dashboard สำหรับ Admin (จัดการผู้ใช้, สิทธิ์, อุปกรณ์, นโยบายเครือข่าย, ประวัติ Session, Audit Log และเวอร์ชัน Agent)
2. **VPN Management API + Mock Identity Provider**: Backend REST API สำหรับจัดการการยืนยันตัวตน (JWT + TOTP ผ่านโครงสร้างที่รองรับ OIDC), ข้อมูล Device และ Peer, บันทึก Session/Audit, จัดการ VPN Policy และสื่อสารกับ VPN Server
3. **Client Agent (Windows 10/11)**: ทำงานบนเครื่อง Windows ของผู้ใช้ เพื่อเชื่อมต่อ/ตัดการเชื่อมต่อ WireGuard Tunnel และรายงานสถานะ/เวอร์ชันของ Client
4. **VPN Server (WireGuard)**: เครื่อง Linux Gateway ที่รัน WireGuard (ผ่าน Open-Source VPN Engine ที่เลือกใน Phase 0) เพื่อ Route ทราฟฟิกที่ได้รับอนุญาตเข้าสู่ Private Network

---

## 2. ความต้องการเชิงฟังก์ชันหลัก (Core Functional Requirements)

### 2.1 การยืนยันตัวตน, MFA และการรองรับ SSO ในอนาคต
*อ้างอิงจาก [1796628906411.jpg](./1796628906411.jpg), [ADR-0001](../docs/adr/0001-totp-mfa-over-sms.md) และ [ADR-0002](../docs/adr/0002-mock-idp-for-future-sso.md):*

1. **Step 1 — Login**: ผู้ใช้กรอก Username และ Password ผ่าน Portal / Mock IdP
2. **Step 2 — MFA Verification**:
   - **การเข้าใช้งานครั้งแรก**: Portal แสดง QR Code (มาตรฐาน RFC 6238 TOTP) ให้ผู้ใช้สแกนด้วยแอป Authenticator ทั่วไปได้ทุกตัว (เช่น Microsoft Authenticator, Google Authenticator ฯลฯ) และกรอกรหัส 6 หลักเพื่อเปิดใช้งาน MFA
   - **การเข้าใช้งานครั้งถัดไป**: ผู้ใช้กรอกรหัส TOTP 6 หลักปัจจุบันจากแอป Authenticator
   - **กรณีทำมือถือหาย/เปลี่ยนเครื่อง**: Admin สามารถกด Reset MFA ให้ผู้ใช้ผ่าน Portal เพื่อบังคับให้ลงทะเบียน QR Code ใหม่ในการ Login ครั้งถัดไป
3. **Step 3 — Verify OTP**: Backend ตรวจสอบความถูกต้องของรหัส TOTP 6 หลักกับ Secret ของผู้ใช้
4. **Step 4 — Issue JWT**: Backend ออก **Access Token** และ **Refresh Token** (JWT)
5. **Step 5 — VPN Connect**: อนุญาตให้ผู้ใช้เชื่อมต่อ `Device` ที่ลงทะเบียนไว้เข้าสู่ระบบ VPN
6. **การเตรียมพร้อมสำหรับ SSO ของบริษัท**: ในระยะแรกจะเก็บข้อมูลบัญชีผู้ใช้ในฐานข้อมูลของ MANGO VPN เองผ่าน **Mock OIDC Identity Provider API** เพื่อให้สามารถสลับไปเชื่อมต่อกับ SSO ของบริษัท (เช่น Microsoft Entra ID) ในอนาคตได้โดยไม่ต้องรื้อ Portal หรือ VPN Management API ใหม่

### 2.2 ขั้นตอนการใช้งานฝั่งผู้ใช้งานทั่วไป (End-User Flow)
*อ้างอิงจาก [1796628906417.jpg](./1796628906417.jpg):*

1. ผู้ใช้ติดตั้ง Windows Client Agent ครั้งแรกและลงทะเบียน `Device` ของตนเอง
2. ผู้ใช้เปิด Browser เข้าไปยัง **MANGO VPN Portal** (หน้าจอแสดง `Portal Online`, `Agent Status`, และสถานะ `Connection`)
3. ผู้ใช้กรอก Username + Password และยืนยันรหัส TOTP MFA
4. ผู้ใช้สั่ง **VPN Connect** *(รูปแบบการสั่งเชื่อมต่อ — กดจาก Browser ส่งไปที่ Agent หรือกดจากแอป Windows Client — จะสรุปให้ชัดเจนใน Phase 0 ตาม Open-Source Engine ที่เลือก)*
5. Backend ตรวจสอบสถานะบัญชี, Role, `Device`, เวอร์ชันขั้นต่ำใน `agent_versions` และ `VPN Policy` ที่ได้รับสิทธิ์
6. Client Agent รับคำสั่ง/คอนฟิกที่ผ่านการยืนยันแล้ว และสั่งเชื่อมต่อ WireGuard Tunnel
7. Backend บันทึกแถวใหม่ใน `vpn_sessions` และ `audit_logs`
8. Portal แสดงสถานะ `Connected` พร้อม `VPN IP` ที่ได้รับ

### 2.3 ฟีเจอร์สำหรับผู้ดูแลระบบ (Admin & Governance)
- **จัดการผู้ใช้และสิทธิ์ (User & Role Management)**: สร้าง แก้ไข ปิดการใช้งานบัญชีผู้ใช้, กำหนดสิทธิ์ `Admin` หรือ `User` และ Reset MFA ให้ผู้ใช้
- **จัดการอุปกรณ์และ Peer (Device & Peer Management)**: ดูรายการเครื่อง Windows (`Device`) ที่ลงทะเบียน (1 ผู้ใช้มีได้หลายเครื่อง), ดู `VPN Peer` ประจำเครื่อง (Public Key + Static VPN IP), อนุมัติหรือเพิกถอนอุปกรณ์
- **จัดการนโยบายเครือข่าย (VPN Policy Management)**: สร้างและกำหนด `VPN Policy` (ชุด Private Network CIDR และ Port/Protocol ที่อนุญาต) ผูกกับ Role หรือ User โดยบังคับใช้ทั้งที่ WireGuard `AllowedIPs` และ Firewall ของฝั่ง VPN Server
- **บันทึก Session และ Audit Log**: บันทึกทุกครั้งที่มีการ Connect/Disconnect ใน `vpn_sessions` และบันทึกทุกเหตุการณ์สำคัญ (Login, Reset MFA, แก้ไขสิทธิ์/นโยบาย) ใน `audit_logs`
- **ควบคุมเวอร์ชันของ Agent (Agent Version Enforcement)**: ติดตามเวอร์ชัน Client ใน `agent_versions` แจ้งเตือนหรือบล็อก Client ที่ต่ำกว่าเวอร์ชันขั้นต่ำพร้อมลิงก์ให้ดาวน์โหลดตัวติดตั้งใหม่ *(ยังไม่ต้องทำระบบ Silent Auto-Updater ใน v1)*

---

## 3. โมเดลโดเมนและโครงสร้างฐานข้อมูล (Domain Model & Database Schema)

คำศัพท์มาตรฐานที่ตกลงร่วมกันใน [GLOSSARY.md](../GLOSSARY.md): **`Device`**, **`VPN Peer`**, **`Routing Peer`**, **`VPN Session`**, **`VPN Policy`**, **`Posture Check`**, **`Audit Event`**, **`Companion Portal`**, **`Admin Dashboard`**

*ครบทั้ง 8 ตารางตามแผนภาพ [1796628906420.jpg](./1796628906420.jpg):*

| ตาราง (Table) | หน้าที่ | ความสัมพันธ์และรายละเอียดสำคัญ |
| :--- | :--- | :--- |
| `users` | บัญชีผู้ใช้งาน | เก็บ username, password hash (local mock IdP), TOTP secret/สถานะเปิดใช้งาน MFA, สถานะบัญชี, `role_id` |
| `roles` | สิทธิ์ `Admin` / `User` | กำหนดสิทธิ์การใช้งาน Portal และ `VPN Policy` เริ่มต้นของแต่ละ Role |
| `devices` | อุปกรณ์ Client (Windows) | 1 `user` มีได้หลาย `devices`; เก็บชื่อเครื่อง/เวอร์ชัน OS, สถานะอุปกรณ์, เวอร์ชัน Agent ที่ติดตั้ง |
| `vpn_peers` | VPN Public Key และ IP | **ความสัมพันธ์ 1-ต่อ-1 กับ `devices`**; เก็บ WireGuard Public Key และ Static VPN IP ประจำเครื่อง |
| `vpn_sessions` | ประวัติการเชื่อมต่อ (Session) | สร้างแถวใหม่**ทุกครั้ง**ที่มีการเชื่อมต่อและตัดการเชื่อมต่อ (`connected_at`, `disconnected_at`, ปริมาณข้อมูล/สถานะ, `device_id`, `user_id`) |
| `vpn_policies` | กำหนดสิทธิ์ Network | ชุด Private CIDR ที่อนุญาต (และตัวเลือก Port/Protocol) ผูกกับ Role หรือ User |
| `audit_logs` | ประวัติการทำรายการ | บันทึกประวัติย้อนหลังแบบแก้ไขไม่ได้ เช่น การ Login, Reset MFA, Connect/Disconnect, การแก้ไขผู้ใช้/อุปกรณ์/Policy |
| `agent_versions` | เวอร์ชัน Agent | เก็บรายการเวอร์ชัน Client ที่ปล่อยใช้งาน, ธงกำหนดเวอร์ชันขั้นต่ำ (minimum version) และลิงก์ดาวน์โหลดตัวติดตั้ง |

---

## 4. แผนการพัฒนาแบ่งตามระยะ (Phased Implementation Roadmap)

### Phase 0 — ประเมินและเลือก Open-Source Foundation (Spike / PoC)
**เป้าหมาย**: ทดลองใช้งานจริงเพื่อเลือก Open-Source WireGuard Engine ที่เสถียรและเหมาะกับระบบมากที่สุดก่อนลงมือสร้างเต็มรูปแบบ

| ตัวเลือก | Tech Stack หลัก | ข้อดี (Pros) | ข้อเสีย (Cons) |
| :--- | :--- | :--- | :--- |
| **Headscale** *(ตัวเลือกแนะนำหลัก)* | Go (Tailscale OSS Control Server) | ตัว Windows Client ของ Tailscale เสถียรมาก; น้ำหนักเบา รันง่ายทั้งใน GNS3 และ AWS; รองรับ OIDC ในตัว (ต่อยอดจาก Mock IdP ไป Microsoft SSO ได้เนียน); ควบคุมหน้าตา MANGO Portal และ Mock IdP ได้เอง 100% | ไม่มี Web Portal และ TOTP ในตัว (เราสร้าง MANGO Portal + Mock IdP ครอบเอง); ใช้ Tailscale Windows Client แทนการเขียน Windows Service เอง |
| **Defguard** | Rust + React/TS + Postgres | เป็น WireGuard แบบ Hub-and-Spoke ตรงตามแผนภาพ; มี TOTP MFA ระดับการเชื่อมต่อในตัว; รองรับ OIDC/Entra ID; มี Windows Client, ACL และ Audit Log พร้อมใช้ | ฟีเจอร์ระดับ Enterprise บางส่วนอยู่ในแพ็กเกจเสียเงิน; โค้ด Backend เป็น Rust แก้ไขลึก ๆ ได้ยากกว่า; การกด Connect อยู่ในแอป Desktop แทน Browser |
| **NetBird** | Go + TS | ครบจบในตัว (Dashboard, Policies, Windows Client, OIDC); Open Source (BSD-3); UX สวยและใช้งานง่าย | ใช้ Container หลายตัว (Management, Signal, Relay, IdP) หนักกว่าตอนเทสใน GNS3; ต้องพึ่ง External IdP สำหรับ MFA |
| **wg-portal** | Go + Vue/TS + Postgres | เป็น Pure WireGuard เรียบง่าย; โค้ดอ่านและ Fork แก้ได้ง่ายที่สุด; ทำตาม 8 ตารางและ Flow กด Connect จาก Browser ได้ตรงเป๊ะ | ไม่มี Windows Client Agent และไม่มี MFA ระดับการเชื่อมต่อในตัว (ต้องพัฒนา 2 ส่วนนี้เพิ่มเอง) |

**เกณฑ์ผ่าน Phase 0**:
- ทดลองรันตัวเลือกอันดับต้น ๆ แบบ Local (เริ่มจาก **Headscale** และอาจเทียบกับ **Defguard**)
- ตรวจสอบ: การเชื่อมต่อจาก Windows Client, การเชื่อม OIDC Auth, การบังคับใช้ Network Policy และ API สำหรับดึง/ควบคุมสถานะ Peer และ Session
- บันทึกผลการตัดสินใจไว้ใน `docs/adr/0003-open-source-vpn-foundation.md`

---

### Phase 1 — พัฒนาและทดสอบระบบแบบ Local (Portal + API + Mock IdP)
**เป้าหมาย**: สร้างตัวระบบแอปพลิเคชันทั้งหมดให้ทำงานร่วมกันได้แบบ Local ก่อนนำเข้าสู่เครือข่ายจำลอง

- **ส่วนหลัก (MVP Core)**:
  - วางโครงสร้าง Monorepo + PostgreSQL Migrations สำหรับครบทั้ง 8 ตาราง
  - สร้าง Mock OIDC/TOTP Identity Provider API (Login, ลงทะเบียน QR TOTP, ตรวจ OTP, ออก/ต่ออายุ JWT, Admin Reset MFA)
  - สร้าง MANGO VPN Portal UI: หน้า Login/MFA, หน้าสถานะการเชื่อมต่อ (`Portal Online`, `Agent Status`, `Connection`, `VPN IP`) และหน้า Admin CRUD พื้นฐานสำหรับ `users`, `roles`, `devices` และ `vpn_peers`
  - สร้าง Mock/Local VPN Engine Adapter เพื่อให้ทดสอบ Frontend + Backend ครบทุก Flow ได้ก่อนโดยยังไม่จำเป็นต้องเปิด WireGuard จริง
- **ส่วนจัดการและกำกับดูแลสำหรับ Admin (Phase 1b)**:
  - หน้าจอและ API จัดการ `vpn_policies`
  - หน้าจอตรวจสอบประวัติ `vpn_sessions` และ `audit_logs`
  - หน้าจอจัดการ `agent_versions` + Endpoint ตรวจสอบเวอร์ชันขั้นต่ำ

---

### Phase 2 — ทดสอบในสภาพแวดล้อมจำลองด้วย GNS3 (Lab Simulation)
**เป้าหมาย**: ทดสอบ WireGuard Tunnel จริง, เครื่อง Windows จริง และการแยกสิทธิ์เครือข่ายในโครงสร้างจำลอง

- สร้าง Topology ใน GNS3:
  - **Windows 10/11 VM** ติดตั้ง Client Agent
  - **Linux VPN Server VM** รัน WireGuard + Open-Source VPN Engine ที่เลือก
  - **Private Network Target VM** (จำลอง Subnet ของ Internal App / Database) เพื่อทดสอบว่า `VPN Policy` อนุญาต/บล็อกได้จริง
- เคสทดสอบ End-to-End:
  - ผู้ใช้ใหม่ลงทะเบียน TOTP → Login → Connect → เข้าถึง Subnet ที่ได้รับสิทธิ์ได้ และถูกบล็อกเมื่อพยายามเข้า Subnet ที่ไม่มีสิทธิ์
  - ผู้ใช้ 1 คนลงทะเบียนหลาย `Device` และยืนยันว่า `VPN Peer` ได้รับ Static VPN IP เดิมทุกครั้งที่ต่อใหม่
  - ยืนยันว่าทุกการ Connect/Disconnect ถูกบันทึกลง `vpn_sessions` และ `audit_logs`
  - ทดสอบ Client เวอร์ชันเก่าแล้วระบบแจ้งเตือน/บล็อกพร้อมแสดงลิงก์ดาวน์โหลด
  - Admin ปิดการใช้งานบัญชีหรือเพิกถอนอุปกรณ์ → ผู้ใช้ไม่สามารถเชื่อมต่อได้

---

### Phase 3 — Deploy บน AWS Cloud จริงและเตรียมพร้อม Enterprise SSO *(เปิดทำงานขนานแบบ Rolling Phase Window ตาม [ADR-0005](../docs/adr/0005-phase3-aws-and-sso-architecture.md))*
**เป้าหมาย**: นำ MANGO VPN ขึ้น AWS ด้วย Terraform, Let's Encrypt HTTPS/STUN, รองรับการสลับไปใช้ OIDC SSO ของบริษัท และแสดงสถานะ `Posture Check` / `Audit Event` โดยให้ Track A (Rain) และ Track B (Sobree) พัฒนาขนานกันได้ทันทีโดยไม่ต้องรอกันระหว่างเฟส

- **Track B (`infra/**`, `lab/**`)**: Terraform AWS VPC (`infra/aws/`), Control-Plane EC2 (`:443/tcp` HTTP/2 + `:3478/udp` STUN + PostgreSQL พร้อมสคริปต์สำรองข้อมูล), `Routing Peer` EC2 สำหรับ Private Subnets (`10.10.20.0/24`, `10.10.10.0/24`) และสคริปต์/คู่มือสลับ Dual-Profile OIDC SSO (`localAuthDisabled: true`)
- **Track A (`apps/companion/**`, `theme/**`)**: ป้ายแจ้งเตือนอัปเดตเวอร์ชันจาก `Posture Check` (`GET /api/posture-checks`), UX รองรับ `AUTH_PROVIDER_LABEL` / `login_expired`, หน้าดู `Audit Event` เฉพาะ `Admin` (`GET /api/events/audit`), และอัปเกรด `/api/companion/health` + structured logging สำหรับรันบน Cloud
- **เกณฑ์ปิดเฟส (Milestone)**: ทดสอบ Smoke Test จากเครื่อง Windows จริงผ่านอินเทอร์เน็ตเข้าสู่ Private Subnet บน AWS VPC (`#124` ใช้สำหรับปิดแผนที่ Phase 3 เท่านั้น ไม่บล็อกการเขียนโค้ด)

---

### Phase 4 — เก็บงานโปรเจกต์จบ, ระบบสาธิต/คุมค่าใช้จ่าย AWS และชุดเอกสารส่งมอบ *(Map `#127`)*
**เป้าหมาย**: ปิดงานโปรเจกต์จบครบ 100% ทั้งฝั่งความทนทานของระบบ สคริปต์สาธิตและลบทรัพยากร AWS ไม่ให้มีค่าใช้จ่ายค้าง รวมถึงชุดเอกสารส่งมอบสองภาษา ผ่าน `/mango-autopilot`

- **Track B (`infra/**`, `lab/**`)**: สคริปต์เตรียมข้อมูลสาธิต (`demo-seed.sh`), สคริปต์ตรวจรับระบบอัตโนมัติ (`smoke-e2e.sh`) และสคริปต์สำรองข้อมูลก่อนทำลายทรัพยากรพร้อมตรวจเช็กค่าใช้จ่าย AWS เป็นศูนย์ (`teardown-aws.sh`)
- **Track A (`apps/companion/**`, `theme/**`)**: เสริมความทนทานของ `Companion Portal` เมื่อ NetBird API ขัดข้องชั่วคราว, ตรวจสอบ Accessibility, เขียน `apps/companion/README.md` และสร้างชุดทดสอบ Regression ครบทุกสถานการณ์สาธิต
- **งานส่งมอบร่วมและปิดโปรเจกต์**: เขียน `README.md` หน้าแรกของโปรเจกต์, คู่มือผู้ใช้งานและผู้ดูแลระบบ 2 ภาษา (`docs/capstone/OPERATIONS-GUIDE.md`), ตารางตรวจสอบย้อนกลับครบ 8 ตารางและ 4 แผนภาพต้นฉบับ (`docs/capstone/TRACEABILITY-MATRIX.md`) และซ้อมสาธิตพร้อมยืนยันการปิดทรัพยากร AWS (`#134`)

---

## 5. แนวทางการแบ่งงานสำหรับนักพัฒนา 2 คน

Tech Stack ที่แนะนำสำหรับการพัฒนาด้วย AI (ปรับเปลี่ยนได้หาก Phase 0 เลือก Fork โปรเจกต์ที่มี Stack เฉพาะ): **TypeScript (Next.js/React)** สำหรับ Portal, **Go หรือ TypeScript (Node.js)** + **PostgreSQL** สำหรับ Management API และ Mock IdP

| สายงาน | ผู้รับผิดชอบหลัก | ขอบเขตงาน |
| :--- | :--- | :--- |
| **Track A — Portal, Auth & Admin** | **นักพัฒนาคนที่ 1** | หน้าเว็บ MANGO VPN Portal (หน้าผู้ใช้ + Admin Dashboard); Mock OIDC/TOTP Identity Provider API; ระบบออก/ต่ออายุ JWT; API และ UI สำหรับ `users`, `roles`, `audit_logs` และ `agent_versions` |
| **Track B — VPN Engine, Policies & Lab** | **นักพัฒนาคนที่ 2** | ทดลองและเลือก OSS VPN Engine ใน Phase 0 (Headscale/Defguard ฯลฯ); ตั้งค่า WireGuard Server และการบังคับใช้ `VPN Policy`; เชื่อมต่อ Backend สำหรับ `devices`, `vpn_peers`, `vpn_sessions`; ตั้งค่า Windows Client Agent; สร้าง GNS3 Lab Topology |

### สัญญากลางที่ต้องตกลงร่วมกันก่อนเริ่ม Phase 1 (Shared Contracts)
เพื่อให้ทั้งสองคนทำงานขนานกันได้โดยเกิด Conflict น้อยที่สุด:
1. **Database Schema (`migrations/`)**: ตกลงโครงสร้าง PostgreSQL ทั้ง 8 ตารางร่วมกันตั้งแต่ต้น
2. **OpenAPI / REST Spec**: ตกลงรูปแบบ API ระหว่าง Portal ↔ Management API ↔ VPN Engine Adapter
3. **Auth / OIDC Contract**: ตกลงโครงสร้าง JWT Claims (`sub`, `role`, `device_id`, `mfa_verified`) ที่ Mock IdP ออกให้

---

## 6. ประเด็นที่ได้ข้อสรุปแล้วและหัวข้อที่รอตัดสินใจในระยะถัดไป

1. **การหมดอายุของ Session และการตัด Tunnel อัตโนมัติ *(สรุปแล้วใน ADR-0003)*:** ตั้งค่า **Peer Session Expiration (`peer_login_expiration: 28800` = 8 ชั่วโมง)** บน NetBird เพื่อตัดการเชื่อมต่อและบังคับยืนยัน TOTP MFA ใหม่อัตโนมัติเมื่อครบเวลา รวมถึงตัดสิทธิ์ทันทีเมื่อ Admin เพิกถอน `Device` หรือระงับบัญชีผู้ใช้
2. **กลไกการสั่ง Connect ระหว่าง Portal ↔ Client Agent *(สรุปแล้วใน ADR-0003)*:** ผู้ใช้งานเชื่อมต่อผ่านแอป **NetBird Official Windows Client** (BSD-3-Clause) ซึ่งเปิดหน้ายืนยันตัวตน OIDC + TOTP บนเบราว์เซอร์ และใช้งาน **Companion Portal** สำหรับดาวน์โหลดตัวติดตั้ง ดูสถานะการเชื่อมต่อ/`VPN Peer` IP และประวัติ `VPN Session`
3. **สถาปัตยกรรม GNS3 Lab สำหรับ Phase 2 *(สรุปแล้วใน ADR-0004)*:** รัน Docker Compose Control Plane ภายใน VM `NetBird-Server` (`192.168.50.10`) ผ่าน HTTPS (`https://*.mango.local`) ด้วย Internal Root CA ร่วมกับ `Alpine-GW` DNS/WAN Cut-off, การแคชไฟล์ GeoIP/ตัวติดตั้งแบบออฟไลน์ และเครื่อง Linux **`Routing Peer`** (`192.168.50.20`, กลุ่ม `MANGO-Routers`) สำหรับส่งต่อทราฟฟิกเข้าสู่ 2 วงแลนภายใน (`10.10.20.0/24` และ `10.10.10.0/24`)
4. **สถาปัตยกรรม AWS Deployment และการทำงานขนานแบบ Rolling Phase Window *(สรุปแล้วใน ADR-0005)*:** ใช้ Terraform สร้าง AWS VPC เดียวพร้อม Control-Plane EC2 (Let's Encrypt `:443/tcp` + `:3478/udp` STUN + EBS PostgreSQL ที่สลับไป RDS ได้ผ่าน `DATABASE_URL`) และ `Routing Peer` EC2 สำหรับวงแลนภายใน, รองรับการสลับไปใช้ Microsoft Entra ID OIDC SSO ด้วย `.env` (`localAuthDisabled: true`, `AUTH_PROVIDER_LABEL`), ดึง `GET /api/posture-checks` และ `GET /api/events/audit` (เฉพาะ `Admin`) แบบสดใน `Companion Portal` พร้อมระบบ CI และ `infra-tools` ที่รองรับการตรวจงานข้ามเครื่องระหว่าง Windows (Rain) และ Linux (Sobree)
