> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/05-troubleshooting-and-reference.md) | **🇹🇭 ภาษาไทย**

> 🏠 [สารบัญคู่มือ](README.md) › [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) › [01 Track A](01-track-a-local-dev.md) · [03 Track C](03-track-c-cloud-deployment.md) · [04 การทดสอบ](04-testing-playbook.md) · **05 การแก้ไขปัญหา** · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)

---

# 05 · การแก้ไขปัญหา ข้อมูลอ้างอิงตัวแปรสภาพแวดล้อม และการปิดระบบ

---

## ตารางพอร์ตของ MANGO VPN v2

| บริการ | พอร์ต (ภายใน) | พอร์ต (Host mapping) | โพรโทคอล |
|---|---|---|---|
| เว็บพอร์ทัล (Portal) | `3000` | `3000` (Admin), `3001` (Staff), `3002` (Customer) | HTTP |
| Control Plane API | `4000` | `4000` | HTTP |
| Headscale Control Plane | `8080` | `8080` | HTTP |
| PostgreSQL | `5432` | `15432` | TCP |
| Headscale Metrics | `9090` | ไม่ expose | HTTP |
| Test Harness | — | `3090` | HTTP |
| Caddy (Cloud) | `80`, `443` | `80`, `443` | HTTP/HTTPS |

> **หมายเหตุ:** MANGO VPN v2 ใช้ Headscale Control Plane และ Tailscale clients แทน Gateway Daemon และ Custom Agent แบบเดิม

---

## การแก้ไขปัญหา

| อาการ | ความหมายโดยทั่วไป | สิ่งที่ควรทำ |
|---|---|---|
| API เริ่มไม่สำเร็จด้วย error ว่าตัวแปรที่จำเป็นหายไป | ไม่มีไฟล์ `.env` หรือ Secret/HEADSCALE_API_KEY ไม่ถูกต้อง | ตรวจว่า `DATABASE_URL`, `JWT_SECRET`, `REFRESH_SECRET`, `TOTP_ENCRYPTION_KEY` และ `HEADSCALE_API_KEY` ถูกตั้งค่า |
| Headscale ไม่เริ่มหรือ health check ไม่ผ่าน | Config ไม่ถูกต้อง หรือพอร์ต `8080` ถูกใช้งานอยู่ | ตรวจ `deploy/headscale/config.yaml`, รัน `docker compose logs headscale` และแน่ใจว่าพอร์ต `8080` ว่าง |
| Pre-Auth Key สร้างไม่ได้ หรือ API ตอบ `502 Bad Gateway` | API เข้าถึง Headscale ไม่ได้ หรือ `HEADSCALE_API_KEY` ไม่ถูกต้อง | ตรวจ `HEADSCALE_URL` (ภายใน Docker: `http://headscale:8080`) และ `HEADSCALE_API_KEY` ใน `.env` ตรงกับ key ที่สร้างจาก `docker exec mango-headscale headscale apikeys create` |
| Tailscale client เชื่อมต่อ Headscale ไม่สำเร็จ | `login-server` URL ไม่ถูกต้อง หรือ Pre-Auth Key หมดอายุ | ตรวจ `--login-server` ชี้ไปที่ Headscale ที่ถูกต้อง และ Pre-Auth Key ยังไม่หมดอายุ |
| Nodes ไม่ปรากฏใน Headscale | Client ยังไม่ได้ใช้ Pre-Auth Key หรือการเชื่อมต่อล้มเหลว | รัน `docker exec mango-headscale headscale nodes list` และตรวจ log ของ Tailscale client |
| นโยบาย ACL ไม่ทำงานตามที่คาด | HuJSON ACL policy ไม่ครอบคลุม Role Tag หรือ subnet ที่ต้องการ | ตรวจ HuJSON ACL policy ผ่าน Admin Portal หรือ `headscale policies view` และตรวจว่า ACL rules ครอบคลุม `tag:*` และ CIDR ที่ต้องการ |
| `docker info` แจ้ง `error during connect` | Docker Engine ไม่ทำงาน | **Windows:** เปิด Docker Desktop รอจนขึ้น **Engine running** **Linux:** `sudo systemctl start docker` |
| Caddy ออกใบรับรอง Let's Encrypt ไม่สำเร็จ (Cloud) | พอร์ต `80`/`443` ถูกบล็อก หรือ DNS ไม่ชี้ไป IP ถูกต้อง | อนุญาต TCP ขาเข้า `80`/`443` ใน Security Group ยืนยันว่า `MANGO_DOMAIN` resolve ไปยัง IP สาธารณะของ VM |
| API ล้มเหลวตอนเริ่มทำงาน | Secret หายไปหรือ `HEADSCALE_API_KEY` ไม่มีค่า | ตรวจว่า `.env` มี `JWT_SECRET`, `REFRESH_SECRET`, `TOTP_ENCRYPTION_KEY` และ `HEADSCALE_API_KEY` ถูกตั้งค่า |

---

## ข้อมูลอ้างอิงตัวแปรสภาพแวดล้อม

### ฐานข้อมูลและ API

| ตัวแปร | ค่าเริ่มต้นหรือตัวอย่าง | ถูกใช้โดย |
|---|---|---|
| `POSTGRES_USER` | `mango` | PostgreSQL, Docker |
| `POSTGRES_PASSWORD` | สร้างอัตโนมัติ | PostgreSQL |
| `POSTGRES_DB` | `mangovpn` | PostgreSQL |
| `POSTGRES_PORT` | `15432` | Compose (Host mapping ของ `5432`) |
| `DATABASE_URL` | `postgresql://mango:<password>@localhost:15432/mangovpn?schema=public` | Prisma, API บน Host |
| `JWT_SECRET`, `REFRESH_SECRET` | สร้างอัตโนมัติ ≥ 32 ตัวอักษร | API |
| `TOTP_ENCRYPTION_KEY` | สร้างอัตโนมัติ 64 hex ตัว | API |
| `NODE_ENV`, `PORT`, `API_PORT` | `PORT` = `4000` | API |
| `CORS_ORIGIN` | `http://localhost:3000` | API |

### Headscale

| ตัวแปร | ค่าเริ่มต้นหรือตัวอย่าง | ถูกใช้โดย |
|---|---|---|
| `HEADSCALE_URL` | `http://127.0.0.1:8080` (Host) / `http://headscale:8080` (Docker) | API ติดต่อ Headscale |
| `HEADSCALE_PUBLIC_URL` | `http://localhost:8080` (dev) / `https://vpn.example.com` (prod) | Pre-Auth Key login server URL, Tailscale clients |
| `HEADSCALE_API_KEY` | สร้างจาก `docker exec mango-headscale headscale apikeys create` | API ยืนยันตัวตนกับ Headscale |
| `HEADSCALE_PORT` | `8080` | Docker Compose |

### UserDirectoryAdapter

| ตัวแปร | ค่าเริ่มต้น | วัตถุประสงค์ |
|---|---|---|
| `AUTH_DIRECTORY_MODE` | `local_prisma` | `local_prisma` (dev/test) หรือ `external_db` (บริษัท login database) |

### พอร์ทัล

| ตัวแปร | ค่าเริ่มต้น | ถูกใช้โดย |
|---|---|---|
| `VITE_API_URL` | `http://localhost:4000` | พอร์ทัล |
| `PORTAL_PORT` | `3000` | พอร์ต Host ของพอร์ทัลใน Compose |

### การ Seed

| ตัวแปร | วัตถุประสงค์ |
|---|---|
| `SEED_ADMIN_USERNAME` | ชื่อผู้ใช้ของบัญชี ADMIN คนแรก |
| `SEED_ADMIN_PASSWORD` | รหัสผ่าน อย่างน้อย 12 ตัวอักษร |
| `SEED_ADMIN_EMAIL` | ไม่บังคับ ค่าเริ่มต้น `<username>@mangovpn.local` |

### ทดสอบ

| ตัวแปร | วัตถุประสงค์ |
|---|---|
| `TEST_HARNESS_PORT` | พอร์ตของ Role Harness (ค่าเริ่มต้น `3090`) |
| `TAILSCALE_ROUTER_AUTHKEY` | Pre-Auth Key สำหรับ Subnet Router `tag:router` ใน test-targets |

---

## คำสั่ง Headscale CLI สำหรับแก้ไขปัญหา

```bash
# ดูรายการ Nodes
docker exec mango-headscale headscale nodes list

# ดูรายการ Pre-Auth Keys
docker exec mango-headscale headscale preauthkeys list -u <username>

# ดู Routes ที่โฆษณา
docker exec mango-headscale headscale routes list

# อนุมัติ Routes ทั้งหมด
docker exec mango-headscale headscale routes enable --all

# ดู HuJSON ACL Policy ปัจจุบัน
docker exec mango-headscale headscale policies view

# ดู API keys
docker exec mango-headscale headscale apikeys list

# สร้าง API key ใหม่
docker exec mango-headscale headscale apikeys create

# ดู log ของ Headscale
docker compose logs headscale
```

---

## การปิดระบบอย่างถูกต้อง

### Track A

1. ในทุกเทอร์มินัลที่รัน `npm run dev:api` หรือ `npm run dev:demo` / `npm run dev:portal:all` ให้กด **Ctrl+C**
2. ในเทอร์มินัลที่รัน `npm run db:start` ให้กด **Ctrl+C** เป็นลำดับสุดท้าย
3. หยุด Docker containers:

```bash
docker compose down
```

4. รัน `npm run db:reset-local` **เฉพาะเมื่อ**ต้องการลบข้อมูลในเครื่องทั้งหมด

### Track C (Cloud VM)

```bash
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud down
```

**อย่า**เพิ่ม `-v` เว้นแต่ต้องการลบ Volume ของ PostgreSQL อย่างตั้งใจ จากนั้นยกเลิกอินสแตนซ์ EC2 และปล่อย Elastic IP

### ภาคผนวก: Docker Smoke Test

```bash
npm run docker:test-targets:down
```

สำหรับสแต็กปกติ: `docker compose down` — **อย่า**เพิ่ม `-v` เว้นแต่ตั้งใจลบข้อมูลฐานข้อมูล

---

**กลับไป:** [สารบัญคู่มือ](README.md) · **เริ่มใหม่:** [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md)

> 🏠 [สารบัญคู่มือ](README.md) › [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) › [01 Track A](01-track-a-local-dev.md) · [03 Track C](03-track-c-cloud-deployment.md) · [04 การทดสอบ](04-testing-playbook.md) · **05 การแก้ไขปัญหา** · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)
