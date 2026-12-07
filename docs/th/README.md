# 🥭 MANGO VPN

> 🌐 **Language / ภาษา**: [🇬🇧 English](../../README.md) | **🇹🇭 ภาษาไทย**

**MANGO VPN v2** คือระบบจัดการการเข้าถึงระยะไกลแบบ Zero-Trust ตามบทบาท (RBAC) ที่ทำงานบน **Headscale** ร่วมกับแอป **Tailscale** อย่างเป็นทางการ (ดู [ADR 0002](../adr/0002-headscale-control-plane.md)) ผู้ใช้เชื่อมต่ออุปกรณ์ด้วย Pre-Auth Key อายุสั้นที่ผูก Role Tag โดยไม่ต้องจัดการไฟล์ `.conf` เอง

---

## 📚 เอกสารประกอบ

- **[🤖 คู่มือการพัฒนาด้วย AI และการกำหนดขอบเขตโปรเจกต์ (`AGENTS.md`)](AGENTS.md)**: **เอกสารบังคับอ่านสำหรับ AI Coding Assistant ทุกตัว** ครอบคลุมกฎการกำหนดขอบเขต การทำงานร่วมกันข้ามโฟลเดอร์ พาธที่ต้องปกป้อง และปราการป้องกันการหลอนของ AI (ดูฉบับภาษาอังกฤษที่ [`AGENTS.md`](../../AGENTS.md) ที่รากโปรเจกต์)
- **[🎓 คู่มือผู้เริ่มต้นและทดสอบระบบทีละขั้นตอน (`tutorial/README.md`)](tutorial/README.md)**: เหมาะสำหรับผู้เริ่มต้น อธิบายการเตรียมระบบ แบบไม่ใช้ Docker และการทดสอบภารกิจต่างๆ
- **[ADR 0002: สถาปัตยกรรม Headscale Control Plane และแอป Tailscale อย่างเป็นทางการ](../adr/0002-headscale-control-plane.md)**
- **[GLOSSARY.md: อภิธานศัพท์โดเมน](../../GLOSSARY.md)**

---

## 0. ภาพรวมสถาปัตยกรรม (v2)

MANGO VPN v2 เป็น **Headscale-backed, Zero-Trust Role-Based Remote Access & Policy Management System** โดยแยกหน้าที่ระหว่าง **Headscale Control Plane** (จัดการ WireGuard mesh, Key, Subnet Route และ ACL Policy) กับ **Control Plane API ของ MANGO** (จัดการยืนยันตัวตน, MFA, RBAC, การแมปผู้ใช้ และธรรมาภิบาล) แอปไคลเอนต์คือ **Tailscale** อย่างเป็นทางการบน Windows, macOS, Linux, iOS และ Android

### แผนผังองค์ประกอบหลัก

| ส่วนประกอบ | แพ็กเกจ / พาธ | เทคโนโลยี | หน้าที่ |
| :--- | :--- | :--- | :--- |
| **Shared Contracts** | [`packages/shared/`](../../packages/shared) (`@mango/shared`) | TypeScript | แหล่งอ้างอิงความจริงแห่งเดียวของ API Contracts, DTOs และ Enums ([`contracts.ts`](../../packages/shared/src/contracts.ts)) |
| **Auth / BFF Control Plane API** | [`Sobree/api/`](../../Sobree/api) (`@mango/api`) | Node.js, Fastify 4, Prisma 5, PostgreSQL 16 | ยืนยันตัวตนรหัสผ่าน + TOTP MFA, หมุนเวียน JWT Session, `UserDirectoryAdapter`, Headscale REST API v1 Client และ Mount `@mango/rain-admin` ใต้ `/api` (พอร์ต `:4000`) |
| **Headscale Control Plane** | [`deploy/headscale/`](../../deploy/headscale) | Headscale v0.25 (`sqlite`, `policy.mode: database`) | เซิร์ฟเวอร์ประสานงาน Tailscale แบบโฮสต์เอง (`:8080`) จัดการ Nodes, Pre-Auth Keys, Subnet Routes และ HuJSON ACL Policy ในฐานข้อมูล |
| **Admin Governance** | [`Rain/admin/`](../../Rain/admin) (`@mango/rain-admin`) | TypeScript, Fastify plugin, Prisma | Endpoints จัดการ Users, Nodes, Pre-Auth Keys, ACL Policies, Audit Logs และ Analytics (Mount ใต้ `/api`) |
| **Web Portal** | [`Rain/portal/`](../../Rain/portal) (`@mango/portal`) | React 18, Vite 5, Tailwind CSS 3, TanStack Query 5, Zod | หน้าเว็บ Dark-mode: MFA Login, แดชบอร์ดตามบทบาท (`ADMIN`, `STAFF`, `CUSTOMER`), **Connect with Tailscale**, Nodes, Pre-Auth Keys, HuJSON ACL Policy Editor, Users, Audit Logs และ Analytics |

### วงจรการเชื่อมต่อแบบต้นน้ำถึงปลายน้ำ (End-to-End)

1. **ล็อกอินด้วยรหัสผ่าน** — พอร์ทัลเรียก `POST /api/auth/login` ระบบตรวจสอบข้อมูลรับรองผ่าน `UserDirectoryAdapter`
2. **ยืนยัน TOTP MFA** — ผู้ใช้กรอกรหัส 6 หลักจากแอปยืนยันตัวตน (`POST /api/auth/verify-otp`) ไม่มีการส่ง OTP ทาง SMS หรือพิมพ์ออก stdout
3. **Session** — API คืน `accessToken` (JWT HS256, 15 นาที) และ `refreshToken` แบบ opaque (7 วัน) โดยหมุนเวียน Refresh Token ทุกครั้งที่ใช้ (`POST /api/auth/refresh`)
4. **ซิงก์ผู้ใช้กับ Headscale 1:1** — เมื่อออก Pre-Auth Key ระบบจะสร้าง/ค้นหา Headscale User ที่ตรงกับผู้ใช้ MANGO (`ensureUser`)
5. **ออก Pre-Auth Key อายุสั้นที่ผูก Role Tag** — `POST /api/vpn/me/preauth-keys` ออกคีย์พร้อม Role Tag (`tag:admin`, `tag:staff`, `tag:customer`) ซึ่งได้มาจาก Role ของผู้ใช้ที่ยืนยันตัวตนแล้วเท่านั้น พร้อมคืนคำสั่ง `tailscale up --login-server ... --authkey ...`
6. **ลงทะเบียน Node ด้วยแอป Tailscale อย่างเป็นทางการ** — ผู้ใช้รันคำสั่งบนอุปกรณ์ Node จะเข้าร่วม tailnet ทันที
7. **บังคับใช้ HuJSON ACL Policy** — สิทธิ์การเข้าถึงระหว่าง Role Tag และ Subnet ถูกกำหนดโดย ACL Policy ที่เก็บในฐานข้อมูล Headscale
8. **เพิกถอนและบันทึก Audit** — แอดมินสามารถตั้งวันหมดอายุ/ลบ Node, ออก/หมดอายุ Pre-Auth Key, อนุมัติ Subnet Route และตรวจ Audit Log ได้ทันที

---

## 1. โครงสร้างคลังโค้ด (Repository Layout)

```text
Mango_VPN_Trainee/
├── Rain/                              # 🌧️ [Rain] Web portal และ Admin CRUD
│   ├── portal/                        # @mango/portal: React 18 + Vite + Tailwind
│   │   ├── src/App.tsx                # Login -> ขั้นตอน TOTP -> แดชบอร์ดตามบทบาท
│   │   ├── src/api/auth.ts            # เรียก login, verify-otp, refresh, logout
│   │   ├── src/components/            # แท็บ Admin: Users, Nodes, Pre-Auth Keys,
│   │   │                              #   Policies, Audit Logs, Analytics, TailscaleConnectCard
│   │   └── src/lib/env.ts             # หา API base URL
│   └── admin/                         # @mango/rain-admin: Fastify plugin ใต้ /api
│       ├── src/index.ts               # adminPlugin: authenticate + ADMIN guard, audit-logs
│       ├── src/users.ts               # /users
│       ├── src/nodes.ts               # /nodes (expire, delete, approve routes)
│       ├── src/preauth-keys.ts        # /preauth-keys
│       ├── src/policies.ts            # /policy และ /policy/templates (HuJSON)
│       ├── src/analytics.ts           # /analytics/summary
│       ├── src/seed.ts                # Seed role ADMIN/STAFF/CUSTOMER และผู้ใช้แอดมินคนแรก
│       └── src/headscale-client.ts    # Type/interface ของ Headscale client ฝั่งแอดมิน
│
├── Sobree/                            # ⚡ [Sobree] Control plane และ Headscale
│   ├── api/                           # @mango/api: control plane บน :4000
│   │   ├── prisma/schema.prisma       # PostgreSQL schema (Roles, Users, AuditLogs, ...)
│   │   ├── src/app.ts                 # buildApp(): CORS, /health, auth, vpn, admin routes
│   │   ├── src/config.ts             # ตรวจสอบ env แบบ Fail-fast
│   │   ├── src/middleware/auth.ts     # authenticate และ requireRole
│   │   ├── src/modules/auth/          # Login, TOTP MFA, refresh rotation, rate limiting
│   │   ├── src/modules/auth/directory/ # UserDirectoryAdapter (local_prisma / external_db)
│   │   ├── src/modules/vpn/vpn.routes.ts # Pre-Auth Keys และรายการ Nodes ของผู้ใช้
│   │   └── src/lib/headscale.ts       # HTTP Client คุยกับ Headscale REST API v1
│
├── packages/
│   └── shared/                        # 🤝 [Shared] @mango/shared (contracts.ts)
│
├── deploy/
│   ├── headscale/                     # config.yaml และ default-policy.hujson
│   └── cloud-vm/                      # Docker Compose + Caddy สำหรับติดตั้งบน Cloud VM
│
├── scripts/                           # env:init, dev-db, dev-demo, check:env, check-guardrails
├── test-targets/                      # เป้าหมายทดสอบแบบคงที่ (admin/staff/customer)
├── docker-compose.yml                 # postgres, headscale, derper (โปรไฟล์), api, portal
├── docker-compose.test-targets.yml    # overlay สำหรับทดสอบการบังคับใช้ Role
├── archive/v1-gns3/                   # คลังเก็บสถาปัตยกรรม v1 เดิม (ดูหัวข้อท้าย)
├── .env.example                       # เทมเพลต environment (คัดลอกเป็น .env)
└── package.json                       # npm workspaces root
```

---

## 2. ความรับผิดชอบของทีม (แยกส่วนแต่ทำงานร่วมกัน)

| ความรับผิดชอบ | Rain 🌧️ | Sobree ⚡ |
| :--- | :--- | :--- |
| **โฟลเดอร์หลัก** | `Rain/` | `Sobree/` และ `deploy/headscale/` |
| **Web Portal UI** | `Rain/portal` | รีวิวสถาปัตยกรรม |
| **Admin CRUD** | `Rain/admin` (`/api/users`, `/api/nodes`, `/api/preauth-keys`, `/api/policy`, `/api/audit-logs`, `/api/analytics/summary`) | Mount plugin ใน `Sobree/api/src/app.ts` |
| **Database seeding** | `Rain/admin/src/seed.ts` | Prisma schema และ migrations |
| **Backend core** | เรียกใช้ auth และ endpoint ฝั่ง VPN | `Sobree/api` (password + TOTP, refresh rotation, Headscale client) |
| **Headscale Control Plane** | ใช้งานผ่าน API | `deploy/headscale/` (config, ACL policy, container) |
| **Shared contracts** | ใช้ `@mango/shared` | นิยาม `@mango/shared` |

> [!IMPORTANT]
> **การทำงานข้ามขอบเขตโดยมี AI ช่วย**: แม้ `Rain/` และ `Sobree/` จะกำหนดความเป็นเจ้าของหลัก แต่ **AI ของนักพัฒนาฝ่ายใดฝ่ายหนึ่งสามารถแก้ไขไฟล์ข้าม `Rain/`, `Sobree/` และ `packages/shared/` ได้บน Feature Branch** เมื่องานนั้นต้องบูรณาการแบบ Full-stack โปรดปฏิบัติตาม [`AGENTS.md`](../../AGENTS.md) ก่อนกำหนดขอบเขตหรือลงมือแก้ไขเสมอ

---

## 3. สถาปัตยกรรม Headscale Control Plane

### Headscale Server (`deploy/headscale/`)

- ไฟล์ [`config.yaml`](../../deploy/headscale/config.yaml): กำหนด `server_url`, `listen_addr: 0.0.0.0:8080`, ช่วง IP ของ tailnet (`prefixes.v4: 100.64.0.0/10`), ใช้ `database.type: sqlite`, เปิด `policy.mode: database` (ACL Policy เก็บในฐานข้อมูลและแก้ไขผ่าน API), เปิด MagicDNS โดเมน `mango.internal`
- ไฟล์ [`default-policy.hujson`](../../deploy/headscale/default-policy.hujson): นโยบาย HuJSON เริ่มต้นที่กำหนด `tagOwners` (`tag:admin`, `tag:staff`, `tag:customer`, `tag:router`), กฎ `acls` แยกตาม Role Tag และ `autoApprovers.routes` สำหรับ Subnet Router

### Role Tag

Role ของผู้ใช้ใน MANGO ถูกแมปเป็น Role Tag แบบตายตัวที่ฝั่งเซิร์ฟเวอร์ (ดู [`roleToAclTag`](../../Sobree/api/src/lib/headscale.ts)):

| Role | Role Tag | สิทธิ์ตาม ACL Policy |
| :--- | :--- | :--- |
| `ADMIN` | `tag:admin` | จัดการระบบทั้งหมด และเข้าถึงทุก Subnet |
| `STAFF` | `tag:staff` | เข้าถึงเครือข่ายภายในที่อนุญาตสำหรับ staff |
| `CUSTOMER` | `tag:customer` | เข้าถึงเฉพาะเครือข่ายที่อนุญาตสำหรับ customer |

### Pre-Auth Key

- ออกผ่าน `POST /api/vpn/me/preauth-keys` โดยรับค่า `reusable`, `ephemeral` และ `ttlMinutes` (จำกัด 5 นาที ถึง 7 วัน ค่าเริ่มต้น 60 นาที)
- ระบบกำหนด Role Tag จาก Role ของผู้ใช้ที่ยืนยันตัวตนแล้วเท่านั้น **ห้ามรับ Tag ที่ส่งมาจาก Client**
- การสร้าง/หมดอายุคีย์ทุกครั้งจะถูกบันทึกใน Audit Log (`PREAUTH_KEY_CREATED`, `PREAUTH_KEY_EXPIRED`)

### Subnet Router

Subnet Router คือ Node ที่ได้รับ `tag:router` ทำหน้าที่ประกาศช่วง IP ภายในองค์กรเข้าสู่ tailnet เพื่อให้ Node ที่ได้รับอนุญาตเข้าถึงทรัพยากรภายในได้โดยไม่ต้องติดตั้ง Tailscale บนทุกเครื่อง การอนุมัติเส้นทาง (`approved_routes`) ทำผ่าน `POST /api/nodes/:id/approve-routes` และมี `autoApprovers.routes` ช่วยอนุมัติอัตโนมัติสำหรับช่วงที่กำหนด

### ACL Policy (HuJSON)

- ACL Policy คือชุดกฎการเข้าถึงแบบประกาศได้ (declarative) ที่กำหนดว่า Role Tag และ Node ใดสื่อสารกันได้
- อ่าน/เขียนผ่าน `GET /api/policy` และ `PUT /api/policy` (มีเทมเพลตที่ `GET /api/policy/templates`)
- Headscale คือ **แหล่งความจริงแห่งเดียว** ของ ACL Policy ที่ใช้งานอยู่ ห้ามคัดลอกมาเก็บเป็นสถานะ authoritative ใน PostgreSQL

---

## 4. ฐานข้อมูล Prisma (5 ตาราง)

Prisma schema ที่ [`Sobree/api/prisma/schema.prisma`](../../Sobree/api/prisma/schema.prisma) ใช้ PostgreSQL 16 และนิยาม 5 โมเดล:

| โมเดล | ตาราง | คำอธิบาย |
| :--- | :--- | :--- |
| `Role` | `roles` | บทบาท `ADMIN`, `STAFF`, `CUSTOMER` (enum `RoleName`) |
| `User` | `users` | บัญชีผู้ใช้ รวมถึง `headscaleUserId` (แมปผู้ใช้กับ Headscale), `authSource` (`local_prisma` / `external_db`), `externalId`, สถานะ TOTP และ `tokenVersion` |
| `AuditLog` | `audit_logs` | บันทึกการกระทำในระบบ (ผู้กระทำ, action, target, IP, metadata) |
| `RefreshToken` | `refresh_tokens` | Refresh Token แบบ opaque พร้อม `familyId` สำหรับตรวจจับการนำ Token ที่หมุนแล้วกลับมาใช้ซ้ำ |
| `AuthRateLimit` | `auth_rate_limits` | ตัวนับและช่วงเวลาล็อกสำหรับการจำกัดความถี่การล็อกอิน/OTP |

> **หมายเหตุ:** ข้อมูลเครือข่าย (Nodes, Pre-Auth Keys, Subnet Routes, ACL Policy) **ไม่** ถูกเก็บซ้ำใน PostgreSQL — `Sobree/api` อ่านและแก้ไข Headscale REST API v1 โดยตรง

---

## 5. User Directory Adapter (`local_prisma` / `external_db`)

`Sobree/api` แยกการตรวจสอบข้อมูลรับรองและการค้นหาไดเรกทอรีผู้ใช้ออกเป็น interface เดียว ชื่อ `UserDirectoryAdapter` ([`Sobree/api/src/modules/auth/directory/`](../../Sobree/api/src/modules/auth/directory)) โดยเลือกใช้ผ่านตัวแปร `AUTH_DIRECTORY_MODE`:

- **`local_prisma`** (ค่าเริ่มต้น): ตรวจสอบรหัสผ่านกับคอลัมน์ในฐานข้อมูล Prisma ท้องถิ่น เหมาะสำหรับ development/testing
- **`external_db`**: เตรียมเชื่อมต่อกับฐานข้อมูลล็อกอินของบริษัท เมื่อตั้งค่านี้ ต้องกำหนด `COMPANY_DB_URL` ด้วย และเมื่อตรวจสอบผ่าน ระบบจะ upsert ผู้ใช้ลง PostgreSQL ท้องถิ่นพร้อม `authSource: external_db`

การมี seam นี้ทำให้สลับแหล่งไดเรกทอรีได้ด้วยการเปลี่ยนค่าคอนฟิก โดยไม่ต้องแก้ Route Handler หรือตรรกะการประสานงานกับ Headscale

---

## 6. Environment Variables

คัดลอก `.env.example` เป็น `.env` แล้วแทนค่า placeholder ทุกตัว API จะตรวจสอบและปฏิเสธการเริ่มทำงานทันทีหากค่าที่จำเป็นขาดหายหรือสั้นเกินไป

```bash
npm run env:init     # สร้าง .env พร้อมค่า Secret แบบสุ่ม (ข้ามแพลตฟอร์ม)
```

ตัวแปรสำคัญสำหรับ v2:

| ตัวแปร | คำอธิบาย |
| :--- | :--- |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` / `POSTGRES_PORT` | การตั้งค่าฐานข้อมูล PostgreSQL |
| `DATABASE_URL` | Connection string ของ Prisma |
| `JWT_SECRET` / `REFRESH_SECRET` | Secret สำหรับ JWT (ต้องยาวอย่างน้อย 32 ตัวอักษร) |
| `TOTP_ENCRYPTION_KEY` | กุญแจเข้ารหัส TOTP Secret (ต้องเป็น hex 64 ตัวอักษร) |
| `HEADSCALE_URL` | URL ภายในที่ API ใช้คุยกับ Headscale (เช่น `http://127.0.0.1:8080`) |
| `HEADSCALE_PUBLIC_URL` | URL สาธารณะของ Headscale ที่ฝังในคำสั่ง `tailscale up` |
| `HEADSCALE_API_KEY` | API Key ฝั่งเซิร์ฟเวอร์สำหรับเรียก Headscale REST API v1 (ห้ามเปิดเผยให้ Client) |
| `AUTH_DIRECTORY_MODE` | `local_prisma` หรือ `external_db` |
| `COMPANY_DB_URL` | จำเป็นเมื่อใช้ `AUTH_DIRECTORY_MODE=external_db` |
| `CORS_ORIGIN` | Origin ที่อนุญาต (ค่าเริ่มต้นใน dev คือ `http://localhost:3000`–`:3002`) |
| `VITE_API_URL` | URL ของ API ที่ Portal ใช้ตอน runtime |

---

## 7. npm Scripts Reference

| คำสั่ง | การทำงาน |
| :--- | :--- |
| `npm install` | ติดตั้งทุก workspace (ใช้ npm เท่านั้น) |
| `npm run build` | Build `@mango/shared` ก่อน แล้ว build ทุก workspace ที่มีสคริปต์ `build` |
| `npm test` | รันชุดทดสอบในทุก workspace |
| `npm run env:init` | สร้าง/อัปเดต `.env` พร้อมค่า Secret แบบสุ่ม |
| `npm run dev:api` | เริ่ม Fastify API (โหมด watch) บน `:4000` |
| `npm run dev:portal` | เริ่ม Vite dev server ของ Portal (Admin UI บน `:3000`) |
| `npm run dev:portal:admin` / `:staff` / `:customer` | เริ่ม Portal ตามบทบาทบน `:3000` / `:3001` / `:3002` |
| `npm run dev:portal:all` | เปิดทั้งสาม Portal พร้อมกัน (Admin, Staff, Customer) |
| `npm run dev:demo` | เปิดทั้งสาม Portal พร้อมกัน (สำหรับสาธิต โดยยังต้องรัน DB, Headscale และ API แยกเทอร์มินัล) |
| `npm run db:start` | เริ่ม PostgreSQL 16 แบบฝังตัวบน `127.0.0.1:15432` โดยไม่ต้องใช้ Docker |
| `npm run db:reset-local` | ลบข้อมูล PostgreSQL แบบฝังตัวใน `.local/postgres` |
| `npm run db:generate` | สร้าง `@prisma/client` จาก schema |
| `npm run db:migrate` | รัน `prisma migrate dev` |
| `npm run db:seed` | รัน seeder เพื่อสร้าง Role และผู้ใช้แอดมินคนแรก |
| `npm run docker:up` / `docker:down` / `docker:logs` | เริ่ม/หยุด/ดู log ของสแต็ก Docker Compose |
| `npm run docker:test-targets:up` / `:down` | เริ่ม/หยุดสแต็กทดสอบการบังคับใช้ Role (`docker-compose.test-targets.yml`) |
| `npm run check:env` | ตรวจความพร้อมของเครื่องมือทั้ง Linux, macOS และ Windows |

> หมายเหตุ: ตัวสแกน guardrail เรียกด้วย `node scripts/check-guardrails.mjs` (ไม่ใช่ npm script)

---

## 8. เริ่มต้นอย่างรวดเร็วด้วย Docker Compose

สแต็กหลักใน [`docker-compose.yml`](../../docker-compose.yml) ประกอบด้วยบริการ `postgres`, `headscale` (และ `derper` แบบเลือกใช้ผ่านโปรไฟล์), `api` และ `portal`

```bash
# 1. สร้างไฟล์ .env พร้อมค่า Secret และตั้งค่า HEADSCALE_API_KEY
npm run env:init

# 2. เริ่มสแต็กทั้งหมด
docker compose up -d

# 3. สร้าง Role และผู้ใช้แอดมินคนแรก
export SEED_ADMIN_USERNAME="admin"
export SEED_ADMIN_PASSWORD="<อย่างน้อย 12 ตัวอักษร>"
npm run db:seed

# 4. เปิดพอร์ทัลที่ http://localhost:3000 และเข้าสู่ระบบด้วยบัญชีแอดมิน
```

- คอนเทนเนอร์ `mango-api` จะรัน `prisma migrate deploy` อัตโนมัติก่อนเริ่ม API
- Headscale เปิดให้ใช้งานที่ `http://localhost:8080` และ API ที่ `http://localhost:4000`
- หากต้องการทดสอบการบังคับใช้สิทธิ์ตาม Role ให้เพิ่ม overlay: `npm run docker:test-targets:up` ซึ่งจะเพิ่ม Subnet Router (Node ที่ติด `tag:router`) และเป้าหมายทดสอบสามโซนสำหรับ `ADMIN`, `STAFF` และ `CUSTOMER`

### การพัฒนาแบบไม่ใช้ Docker (Rain)

Rain พัฒนาพอร์ทัลและ Admin CRUD ได้โดยใช้เพียง Node.js และ Git:

```bash
npm run env:init        # สร้าง .env
npm run db:start        # PostgreSQL 16 แบบฝังตัว (127.0.0.1:15432)
npm run db:generate
npm run db:migrate
npm run db:seed         # ต้องมี SEED_ADMIN_USERNAME / SEED_ADMIN_PASSWORD
docker compose up -d headscale   # เซิร์ฟเวอร์ประสานงาน Headscale (:8080)
npm run dev:api         # API (:4000)
npm run dev:portal:all  # พอร์ทัลทั้งสามบทบาท
```

---

## 9. การติดตั้งบน Cloud VM

โฟลเดอร์ [`deploy/cloud-vm/`](../../deploy/cloud-vm) มี [`docker-compose.cloud.yml`](../../deploy/cloud-vm/docker-compose.cloud.yml) และ [`Caddyfile`](../../deploy/cloud-vm/Caddyfile) สำหรับติดตั้งสแต็กทั้งชุดบน Cloud VM เครื่องเดียว โดย Caddy จัดการ HTTPS อัตโนมัติ (เช่น บน AWS EC2 Ubuntu 24.04) ให้ตั้งค่าโดเมนและ Secret ใน `.env.cloud` แล้วรัน:

```bash
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file deploy/cloud-vm/.env.cloud up -d --build
```

---

## 10. การจัดเก็บสถาปัตยกรรม v1 (Archived)

สถาปัตยกรรม **MANGO VPN v1** เดิม (custom Go gateway daemon, custom endpoint agent และการจัดการไฟล์ `.conf` แบบแมนนวล) ถูก **เลิกใช้แล้ว** และแทนที่ด้วย Headscale Control Plane + แอป Tailscale อย่างเป็นทางการตาม [ADR 0002](../adr/0002-headscale-control-plane.md)

ไฟล์และเอกสารของ v1 ถูกเก็บไว้เพื่ออ้างอิงเชิงประวัติศาสตร์ที่ [`archive/v1-gns3/`](../../archive/v1-gns3) (รวมถึงห้องแล็บ GNS3 เดิม) **ห้ามนำไฟล์เหล่านี้ไปใช้ติดตั้ง MANGO VPN v2** ให้ใช้ `docker-compose.yml`, `docker-compose.test-targets.yml` หรือ `deploy/cloud-vm/` แทน
