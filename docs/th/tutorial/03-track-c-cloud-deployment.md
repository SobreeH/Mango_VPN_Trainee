> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/03-track-c-cloud-deployment.md) | **🇹🇭 ภาษาไทย**

← ก่อนหน้า: [Track B: ห้องแล็บ GNS3 จำลองคลาวด์ (B1 และ B2)](02-track-b-gns3-mock-cloud.md) | 📚 [สารบัญคู่มือ](README.md) | ถัดไป: [คู่มือการทดสอบระบบ](04-testing-playbook.md) →

# ☁️ Track C: เดโมการ Deploy บน Cloud จริง

Track C พา MANGO VPN ออกจากโน้ตบุ๊กขึ้นสู่โลกอินเทอร์เน็ตจริง สองรูปแบบ ผู้ใช้ทุกบทบาทเชื่อมต่อจาก Windows และติดตั้ง Agent `.exe` ที่ดาวน์โหลดจาก `/downloads/` บน Portal จากนั้นจับคู่ด้วยคลิกเดียว:

- **Part C1 - Cloud VM เครื่องเดียว:** VM Linux หนึ่งเครื่องรันสแตก Docker ทั้งหมดไว้หลัง Caddy ซึ่งขอ HTTPS ให้อัตโนมัติ รวดเร็ว ประหยัด และเหมาะสำหรับเดโมสดหรือการนำร่องขนาดเล็ก
- **Part C2 - สแตก AWS แบบ Managed:** เทมเพลต CloudFormation `aws-managed` จัดเตรียม VPC, RDS PostgreSQL 16 แบบส่วนตัว, บริการ ECS Fargate แบบส่วนตัว, ALB, Secrets Manager และ EC2 WireGuard gateway เฉพาะทาง นี่คือเส้นทางที่มีรูปร่างเหมือนโปรดักชัน

> **ก่อนเริ่ม:** อ่าน `deploy/cloud-vm/README.md` (C1) และ `deploy/aws-managed/README.md` (C2) หน้านี้คือคำแนะนำแบบพาทำทีละขั้น ส่วนไฟล์เหล่านั้นคือเอกสารอ้างอิงฉบับย่อ

---

## ภาพรวม: C1 กับ C2 ในพริบตา

| มิติ | Part C1 - Cloud VM เครื่องเดียว | Part C2 - สแตก AWS แบบ Managed |
| --- | --- | --- |
| **รูปร่าง** | VM Ubuntu 24.04 หนึ่งเครื่องรัน `postgres`, `vpn-gateway`, `api`, `portal` และ `caddy` ผ่าน Compose | VPC ที่มี RDS ส่วนตัว + ECS Fargate ส่วนตัว (`api`, `portal`) + ALB ที่หันสู่อินเทอร์เน็ต + EC2 WireGuard gateway เฉพาะทาง |
| **ค่าใช้จ่ายโดยเปรียบเทียบ** | ต่ำสุด - อินสแตนซ์เล็กหนึ่งเครื่อง | สูงกว่า - NAT Gateway, RDS, Fargate, EC2, EIP, CloudWatch Logs, พื้นที่จัดเก็บ ECR |
| **เวลาในการตั้งค่า** | ไม่กี่นาที | นานกว่า: ตรวจสอบสแตก, Push สามอิมเมจ, เติมสอง Secret, เริ่ม Gateway, Scale บริการ, Seed |
| **กลไก HTTPS** | Caddy ขอและต่ออายุ Let's Encrypt อัตโนมัติบนพอร์ต `80`/`443` | ARN ของใบรับรอง ACM บน ALB (`CertificateArn`) หรือ dev แบบ HTTP-only โดยเว้น `CertificateArn` ว่าง |
| **ฐานข้อมูล** | คอนเทนเนอร์ PostgreSQL 16 บน VM เดียวกัน (Docker network ส่วนตัว) | RDS PostgreSQL 16 แบบส่วนตัวและเข้ารหัส เข้าถึงได้เฉพาะจาก security group ของ API |
| **เหมาะที่สุดสำหรับ** | เดโมเร็ว, ผู้ฝึกงาน, การ Deploy ขนาดเล็กหนึ่งชุด | การสาธิตโครงสร้างระดับโปรดักชันแบบ Managed และ least-privilege |

> **ทำไม HTTPS จึงไม่ใช่ตัวเลือกเสริมสำหรับ Chromium:** Portal เรียก Agent ในเครื่องที่ `http://127.0.0.1:47821` กฎ **Private Network Access** ของ Chromium จะบล็อกหน้าที่ให้บริการจาก origin `http://` ระยะไกลธรรมดา ไม่ให้เข้าถึง loopback origin **HTTPS** ที่เชื่อถือได้ (Let's Encrypt บน VM หรือใบรับรอง ACM บน ALB) คือสิ่งที่ทำให้เบราว์เซอร์จับคู่กับ Agent ได้ ไม่มีทางเลี่ยง ให้ origin TLS จริงแก่ Portal C2 ให้บริการเฉพาะ HTTP จนกว่าคุณจะใส่ ARN ของใบรับรอง ดังนั้นให้ใช้ C1 หรือเพิ่มใบรับรองก่อนทดสอบ Agent จากเบราว์เซอร์ระยะไกล

---

# Part C1: VM Linux เครื่องเดียว (AWS EC2 Ubuntu 24.04)

## C1.0 ตารางผู้ให้บริการที่เทียบเท่า Cloud

ขั้นตอนด้านล่างใช้ AWS EC2 แต่ไฟล์ compose เดียวกันใช้ได้กับผู้ให้บริการรายใดก็ได้ เลือกหนึ่งแถวแล้วแปลงการกระทำที่เฉพาะกับผู้ให้บริการนั้น

| ผู้ให้บริการ | อิมเมจที่เทียบเท่า | Firewall / Security Group | Static IP | การเข้าถึง SSH |
| --- | --- | --- | --- | --- |
| **AWS EC2** | Ubuntu Server 24.04 LTS (`t3.small` หรือ `t4g.small`) | Security Group ขาเข้า: TCP 80, TCP 443, UDP 51820, TCP 22 แบบจำกัด (หรือ SSM) | Elastic IP | SSH key pair หรือ SSM Session Manager |
| **DigitalOcean** | Ubuntu 24.04 Droplet | Cloud Firewall ขาเข้า: 80, 443, 51820/udp, 22 | Reserved IP | SSH key |
| **GCP Compute Engine** | Ubuntu 24.04 `e2-small` | กฎ VPC firewall: `tcp:80,443`, `udp:51820`, `tcp:22` แบบจำกัด | Static external IP | SSH ผ่านคอนโซลหรือ key |
| **Azure** | Ubuntu 24.04 `Standard_B1s` | Network Security Group ขาเข้า: 80, 443, 51820/udp, 22 แบบจำกัด | Static public IP | SSH key หรือ Bastion |
| **Linode / Akamai** | Ubuntu 24.04 `g6-nanode-1` | Cloud Firewall: 80, 443, 51820/udp, 22 | Reserved IP | SSH key |
| **Oracle Cloud Always Free** | Ubuntu 24.04 Ampere `VM.Standard.A1.Flex` | Security List / NSG: 80, 443, 51820/udp, 22 แบบจำกัด | Reserved public IP | SSH key |

## C1.1 จัดเตรียม VM และล็อก Security Group ให้แน่นหนา

- **AMI / อิมเมจ:** Ubuntu Server 24.04 LTS
- **ชนิดอินสแตนซ์:** `t3.small` (x86) หรือ `t4g.small` (Arm) `t4g` ถูกกว่า แต่หมายความว่าอิมเมจตัวช่วยที่ Build ในเครื่องต้องเป็น `linux/arm64`
- **IMDSv2:** บังคับใช้ (HTTP tokens = required) อย่าอนุญาต IMDSv1
- **พื้นที่จัดเก็บ:** EBS/gp3 root volume แบบเข้ารหัส
- **กฎ Security Group ขาเข้า:** **เฉพาะ** เหล่านี้เท่านั้น
  - TCP `80` (Caddy HTTP + การท้าทายของ Let's Encrypt)
  - TCP `443` (HTTPS portal/API)
  - UDP `51820` (WireGuard)
  - TCP `22` จำกัดเฉพาะ `/32` ของคุณเอง หรือละเว้นทั้งหมดแล้วใช้ AWS SSM

> ⚠️ **ห้ามเปิด `5432`, `4000` หรือ `50051` สู่อินเทอร์เน็ตเด็ดขาด** PostgreSQL, API และ gateway daemon API อยู่ใน Docker network ส่วนตัว ใน `deploy/cloud-vm/docker-compose.cloud.yml` มีเพียง WireGuard UDP และ Caddy HTTP(S) เท่านั้นที่ถูกเผยแพร่ไปยัง Host ของ VM

## C1.2 กลยุทธ์โดเมน / HTTPS (สามเส้นทางชัดเจน)

**เส้นทางที่ 1 - ค่าเริ่มต้นแบบไม่มีโดเมน (`sslip.io`)** `sslip.io` แมปชื่อโฮสต์ที่เป็น IP คั่นด้วยขีดกลับไปยัง IP นั้น คุณจึงได้ HTTPS จาก Let's Encrypt โดยไม่ต้องมีบัญชี DNS หาก Public IP ของคุณคือ `198.51.100.24` ให้ตั้งค่า:

```sh
MANGO_DOMAIN=198-51-100-24.sslip.io
```

Caddy จะขอใบรับรองโดยอัตโนมัติเมื่อตั้งค่า `MANGO_DOMAIN` แล้วและพอร์ต `80`/`443` เข้าถึงได้

**เส้นทางที่ 2 - โดเมนที่กำหนดเอง** ชี้ `A` record สำหรับ `vpn.example.com` ไปยัง Public IP ของ VM แล้วตั้งค่า `MANGO_DOMAIN=vpn.example.com` Caddy จะขอ TLS จาก Let's Encrypt โดยอัตโนมัติ `deploy/cloud-vm/Caddyfile` ยังมีบล็อก **dual-subdomain** ที่คอมเมนต์ไว้ (`vpn.example.com` และ `api.vpn.example.com`) ซึ่งคุณเปิดใช้ได้หากต้องการแยก origin ของ Portal และ API

**เส้นทางที่ 3 - ทางถอยแบบ HTTP (หากพอร์ต `80`/`443` ถูกบล็อก)** เปิดใช้บล็อก `:80` server ที่คอมเมนต์ไว้ใน `deploy/cloud-vm/Caddyfile` เริ่มสแตก แล้วเปิด SSH local port-forward และเปิดเบราว์เซอร์ไปที่ `http://localhost:8080`:

```sh
ssh -L 8080:localhost:80 ubuntu@<VM_PUBLIC_IP>
```

> เส้นทางที่ 3 เป็น**ทางถอยสำหรับ dev เท่านั้น** เนื่องจากเป็น origin `http://` ธรรมดา Chromium Private Network Access อาจบล็อกการเรียก Agent ในเครื่องของ Portal

## C1.3 Bootstrap Docker, `.env.cloud` และเปิดใช้งาน

SSH เข้า VM และติดตั้ง Docker Engine + Compose v2:

```sh
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"     # ออกจากระบบแล้วเข้าใหม่ หรือใช้ `sg docker`
docker compose version
```

Clone repository และสร้าง `.env.cloud`:

```sh
git clone <your-repo-url> Mango_VPN_Trainee
cd Mango_VPN_Trainee
cp deploy/cloud-vm/.env.cloud.example .env.cloud
```

เติม Secret ทุกช่องว่างใน `.env.cloud` คุณสร้างได้ด้วยคำสั่งเชลล์ที่ระบุไว้ (จาก `.env.example`):

```sh
openssl rand -base64 32    # JWT_SECRET, REFRESH_SECRET, DAEMON_SHARED_SECRET (≥ 32 ตัวอักษร)
openssl rand -hex 32       # TOTP_ENCRYPTION_KEY (64 hex ตัวอักษรพอดี)
openssl rand -base64 24 | tr '+/' '-_' | tr -d '=\n'   # POSTGRES_PASSWORD
```

สำหรับคู่กุญแจ WireGuard ให้ติดตั้ง `wireguard-tools` แล้วสร้าง หรือให้เครื่องมือของ repository ทำให้:

```sh
# ทางเลือก A (ต้องมี wireguard-tools):
sudo apt-get install -y wireguard-tools
wg genkey | tee wg-private.key | wg pubkey > wg-public.key

# ทางเลือก B (ใช้ crypto ของ Node; เขียน .env จาก .env.example พร้อม
# Secret ใหม่และคู่กุญแจ Curve25519 แล้วคัดลอกค่าไปยัง .env.cloud):
npm install
npm run env:init -- --output .env.cloud
```

> `npm run env:init -- --output .env.cloud` สร้างไฟล์จาก `.env.example` ดังนั้นมันจะ**ไม่มี** `MANGO_DOMAIN` ให้เพิ่มหรืออัปเดตค่าที่เฉพาะกับ cloud สี่ค่าด้านล่างด้วยมือ

ตั้งค่าที่เฉพาะกับ cloud สี่ค่าใน `.env.cloud` (ใช้เส้นทางที่ 1 เป็นตัวอย่าง):

```sh
MANGO_DOMAIN=198-51-100-24.sslip.io
WG_SERVER_ENDPOINT=<PUBLIC_IP>:51820
CORS_ORIGIN=https://<MANGO_DOMAIN>
VITE_API_URL=https://<MANGO_DOMAIN>
```

สำหรับรูปแบบ Caddy แบบ same-origin ทั้ง `CORS_ORIGIN` และ `VITE_API_URL` ต่างก็เป็น `https://<MANGO_DOMAIN>`: เบราว์เซอร์เข้าถึง `/api` ผ่าน Caddy

ก่อน Build Portal ให้วาง Windows Agent installer ที่ต้องการเผยแพร่ไว้ใน `deploy/cloud-vm/downloads/` (เช่น `mango-agent-setup-2.0.0.exe`) โฟลเดอร์นี้ถูก mount แบบอ่านอย่างเดียวและ Caddy เปิดให้ดาวน์โหลดผ่าน `https://<MANGO_DOMAIN>/downloads/<ชื่อไฟล์>.exe` ตรวจว่า URL ดังกล่าวเปิด/ดาวน์โหลดได้ แล้วใช้ URL เดียวกันเมื่อลงทะเบียน Agent Version ใน Portal

เปิดใช้งานสแตก:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud up -d --build
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud ps
```

**สิ่งที่ควรเห็น:** `postgres`, `vpn-gateway`, `api`, `portal` และ `caddy` ทำงานอยู่ โดยบริการที่มี health check สองตัวรายงาน `healthy` จากนั้นตรวจสอบ:

```sh
curl --fail "https://<MANGO_DOMAIN>/health"
```

**ทางเลือกเสริม - พิสูจน์การบังคับใช้ `nftables` ตามบทบาทผ่านอินเทอร์เน็ตจริง** เพิ่ม targets overlay ซึ่งรันโหนดเป้าหมายส่วนตัวทั้งสามบนเครือข่ายภายใน (ไม่มี public harness และไม่มีพอร์ต public harness):

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml \
  -f deploy/cloud-vm/docker-compose.cloud-targets.yml \
  --env-file .env.cloud up -d --build
```

Overlay จะ Route `10.99.0.0/24`, `10.20.0.0/16` และ `10.30.0.0/24` ผ่านเครือข่ายเป้าหมายส่วนตัวของ Gateway ดังนั้นเมื่อ Client เชื่อมต่อแล้ว คุณจะทำตารางการเข้าถึงชุดเดียวกับที่ใช้ใน Track B ซ้ำได้

## C1.4 Seed ADMIN และ (ทางเลือก) นโยบายเป้าหมายภายในคอนเทนเนอร์ `api`

อิมเมจ API รัน Prisma migration ตอนเริ่มทำงานและมี Seeder ที่คอมไพล์แล้ว (`Rain/admin/dist/seed.js` และ `Rain/admin/dist/seed-test-targets.js`) ดังนั้นคุณ Seed ภายในคอนเทนเนอร์ได้โดยไม่ต้องเปิดเผยพอร์ต PostgreSQL `5432`:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud exec \
  -e SEED_ADMIN_USERNAME=admin \
  -e SEED_ADMIN_PASSWORD='<Choose-12+-Char-Password>' \
  api node Rain/admin/dist/seed.js
```

หากคุณเปิดใช้ targets overlay ให้ Seed ชุดนโยบาย Track B ด้วย (ใช้เมทริกซ์ RBAC เดียวกับห้องแล็บ GNS3 สองโปรเจกต์ B1 และ B2 ใน[บทที่ 02](02-track-b-gns3-mock-cloud.md)):

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml \
  -f deploy/cloud-vm/docker-compose.cloud-targets.yml \
  --env-file .env.cloud exec api node Rain/admin/dist/seed-test-targets.js
```

**สิ่งที่ควรเห็น:** `Seeded roles [ADMIN, STAFF, CLIENT] and ADMIN user "admin".` และเมื่อคุณ Seed นโยบายแล้ว `Seeded 12 Track B VPN policies.` ใช้รหัสผ่านยาวอย่างน้อย 12 ตัวอักษรและบันทึกไว้อย่างปลอดภัย

## C1.5 ดาวน์โหลด ติดตั้ง และจับคู่ Windows Agent ผ่านอินเทอร์เน็ต

บน Windows client ของผู้ใช้แต่ละบทบาท เปิด `https://<MANGO_DOMAIN>` และลงชื่อเข้าใช้ด้วยบัญชีของผู้ใช้นั้น จาก **Help** ดาวน์โหลด **Download MANGO Agent Installer** หรือใช้ URL `/downloads/<ชื่อไฟล์>.exe` ที่ลงทะเบียนไว้ เปิดไฟล์ `.exe` และทำขั้นตอนติดตั้งให้เสร็จ

กลับไปที่ Portal > **VPN Connect** แล้วคลิก **Pair Agent (One Click)** (ภาษาไทย **จับคู่ Agent อัตโนมัติ**) จากนั้นคลิก **Connect VPN** ไม่ต้องรัน `go run .` หรือกรอก pairing token ด้วยตนเอง

ตรวจสอบ handshake บน VM:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud \
  exec vpn-gateway wg show
```

**สิ่งที่ควรเห็น:** Peer `wg0` พร้อม Public Key ของ Client และ IP ที่จัดสรร (`10.13.13.2`) บน Windows ให้ตรวจอุโมงค์ `mango0` และ handshake ในแอป WireGuard for Windows หากคุณเปิดใช้ targets overlay ให้ทดสอบโซนขณะเชื่อมต่อ หากอุปกรณ์เดียวกันใช้หลายบัญชี ให้จัดการ fingerprint ตามขั้นตอนของระบบ ไม่ควรสมมติว่า Agent จะเพิ่ม suffix ต่อ username ให้อัตโนมัติ:

| บทบาทที่เชื่อมต่อ | `10.99.0.10` (admin) | `10.20.0.10` (staff) | `10.30.0.10` (client) |
| --- | --- | --- | --- |
| ADMIN | ALLOW | ALLOW | ALLOW |
| STAFF | DENY | ALLOW | ALLOW |
| CLIENT | DENY | DENY | ALLOW |

## C1.6 การล้างข้อมูลของ C1

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud down
```

เพิ่ม `-f deploy/cloud-vm/docker-compose.cloud-targets.yml` เมื่อ overlay ทำงานอยู่ **อย่า**เพิ่ม `-v` เว้นแต่คุณต้องการทำลาย Volume ของ PostgreSQL จากนั้นยกเลิกอินสแตนซ์ EC2 และหากคุณจัดสรรไว้ ให้**ปล่อย Elastic IP** เพื่อหยุดการคิดค่าบริการ

---

# Part C2: สแตก AWS แบบ Managed

ขั้นตอนนี้ Deploy ไฟล์ `deploy/aws-managed/template.yaml` ด้วย CloudFormation โดยจะสร้าง VPC, RDS PostgreSQL 16 แบบ private, Secret ใน Secrets Manager, ECR repository สามตัว (`api`, `portal`, `vpn-daemon`), ECS Fargate services สำหรับ API และ portal, Application Load Balancer แบบเข้าถึงจากอินเทอร์เน็ต และ EC2 WireGuard gateway ที่มี Elastic IP

เอกสารอ้างอิงฉบับเต็มแบบทีละคำสั่งอยู่ที่ [`deploy/aws-managed/README.md`](../../en/deploy/aws-managed.md) บทนี้เดินตามขั้นตอนเดียวกันพร้อมจุดตรวจสอบ หากต้องการตารางพารามิเตอร์ บันทึกสถาปัตยกรรม หรือรายการแก้ไขปัญหา ให้ดูที่ README

## C2.0 สิ่งที่คุณจะได้เมื่อทำเสร็จ

- Stack ชื่อ `mango-vpn-prod` (หรือชื่อที่คุณเลือก) ใน Region ของคุณ
- API และ portal ทำงานบน ECS Fargate หลัง ALB
- RDS PostgreSQL อยู่ใน private subnet และ API container จะรัน migration ตอนเริ่มทำงาน
- WireGuard gateway เป็น EC2 (`t4g.micro`, arm64) ที่รันคอนเทนเนอร์ `vpn-daemon`
- บัญชี admin หนึ่งบัญชีที่ seed ไว้ สำหรับล็อกอินผ่าน portal (ผ่าน HTTP หรือ HTTPS หากคุณใส่ใบรับรอง ACM)

API และ portal เริ่มที่ **ศูนย์ task** คุณจะเพิ่มจำนวนได้หลังจากมี image, Secret และ key ของ gateway ครบแล้วเท่านั้น

## C2.1 เตรียมพารามิเตอร์

```bash
cp deploy/aws-managed/parameters.example.json deploy/aws-managed/parameters.json
```

แก้ไข `parameters.json` ตั้งค่า `AllowedWebCidr` เป็น IP สาธารณะของ Windows client (เช่น `203.0.113.5/32`) และตั้ง `AllowedWireGuardCidr` เป็นช่วง IP ที่ครอบคลุมไคลเอนต์ของคุณ สำหรับการทดสอบ Agent จาก Windows ให้ระบุ `CertificateArn` ของใบรับรอง ACM เพื่อเปิด Portal ผ่าน HTTPS; การเว้นค่านี้ว่างเหมาะเฉพาะการตรวจสอบหน้าเว็บผ่าน HTTP เพราะ browser อาจบล็อกการเรียก Agent แบบ loopback จาก origin HTTP ระยะไกล เว้น `WgServerPublicKey` ว่างไว้ก่อน ตารางพารามิเตอร์ใน README อธิบายแต่ละค่า

**จุดตรวจสอบ:** มีไฟล์ `parameters.json` ในเครื่อง และไม่ได้ commit ขึ้น version control

## C2.2 Deploy stack

```bash
aws cloudformation create-stack \
  --region <AWS_REGION> \
  --stack-name mango-vpn-prod \
  --template-body file://deploy/aws-managed/template.yaml \
  --parameters file://deploy/aws-managed/parameters.json \
  --capabilities CAPABILITY_IAM

aws cloudformation wait stack-create-complete --region <AWS_REGION> --stack-name mango-vpn-prod
```

การ Deploy ครั้งแรกใช้เวลาประมาณ 15 ถึง 25 นาที เมื่อเสร็จให้แสดง outputs คุณจะต้องใช้ `ApiEcrRepoUri`, `PortalEcrRepoUri`, `VpnDaemonEcrRepoUri`, `AlbDnsName`, `WireGuardGatewayInstanceId`, `WireGuardKeySecretArn`, `DatabaseUrlSecretArn`, `TotpEncryptionSecretArn`, `ApiServiceName`, `PortalServiceName` และ `EcsClusterName`:

```bash
aws cloudformation describe-stacks --region <AWS_REGION> --stack-name mango-vpn-prod \
  --query 'Stacks[0].Outputs[].[OutputKey,OutputValue]' --output table
```

**จุดตรวจสอบ:** สถานะ Stack เป็น `CREATE_COMPLETE` และตาราง outputs แสดง ECR URI กับ ID ของอินสแตนซ์ gateway

## C2.3 ใส่ค่า Secret

มี Secret สองตัวที่เป็นค่า placeholder ต้องใส่ค่าจริง อย่าพิมพ์ค่าเหล่านี้ออกทางเทอร์มินัลหรือวางลงในประวัติคำสั่ง

**TOTP encryption key** สร้าง key hex 64 ตัวอักษรใหม่จากไฟล์ชั่วคราว แล้วลบไฟล์:

```bash
umask 077
jq -n --arg k "$(openssl rand -hex 32)" '{key:$k}' > /tmp/totp-secret.json
aws secretsmanager put-secret-value --region <AWS_REGION> \
  --secret-id <TotpEncryptionSecretArn> \
  --secret-string file:///tmp/totp-secret.json
shred -u /tmp/totp-secret.json
```

**Database URL** เปิด `DbMasterSecret` ใน AWS Management Console เลือก **Retrieve secret value** แล้วคัดลอกฟิลด์ `password` จากนั้นเปิด `DatabaseUrlSecret` เลือก **Edit** แล้วตั้งค่าเป็น:

```json
{"url":"postgresql://mango:<DB_PASSWORD>@<RDS_ENDPOINT>:5432/mangovpn?schema=public"}
```

`<RDS_ENDPOINT>` คือ output `RdsEndpoint` หากรหัสผ่านมี `:`, `#`, `%` หรือ `?` ให้เข้ารหัส percent สำหรับอักขระเหล่านั้นใน URL

**จุดตรวจสอบ:** Secret ทั้งสองมีรูปแบบที่ถูกต้อง key ของ WireGuard ยังเป็น placeholder จนกว่าจะทำ C2.5

## C2.4 Build และ push image สามตัว

ก่อน Build Portal ให้วาง Windows Agent installer ใน `Rain/portal/public/downloads/` เพื่อรวมไฟล์ไว้ใน Portal image และให้ดาวน์โหลดได้ที่ `http(s)://<AlbDnsName>/downloads/<ชื่อไฟล์>.exe` หลัง Build หากมีการเปลี่ยนไฟล์ installer ต้อง Build และ Push Portal image ใหม่

ล็อกอิน ECR แล้ว build จากรากของ repository สำหรับ API และ portal ให้ build เป็น `linux/amd64` เพราะเทมเพลตไม่ได้ตั้ง runtime platform ของ Fargate ส่วน VPN daemon ให้ build เป็น `linux/arm64` เพราะ gateway เป็น arm64:

```bash
ECR=<ACCOUNT_ID>.dkr.ecr.<AWS_REGION>.amazonaws.com
aws ecr get-login-password --region <AWS_REGION> | docker login --username AWS --password-stdin $ECR

docker buildx build --platform linux/amd64 -f Sobree/api/Dockerfile \
  -t $ECR/mango-vpn-prod-api:latest --push .

docker buildx build --platform linux/amd64 -f Rain/portal/Dockerfile \
  --build-arg VITE_API_URL=http://<AlbDnsName> \
  -t $ECR/mango-vpn-prod-portal:latest --push .

docker buildx build --platform linux/arm64 -f Sobree/vpn-daemon/Dockerfile \
  -t $ECR/mango-vpn-prod-vpn-daemon:latest --push .
```

`VITE_API_URL` ใช้เฉพาะ origin ของ ALB โดยไม่มี `/api` ต่อท้าย ให้ใช้ `https://` หากคุณตั้ง `CertificateArn`

**จุดตรวจสอบ:** ECR repository ทั้งสามแต่ละตัวมี image แท็ก `latest`

## C2.5 เริ่ม WireGuard gateway

เปิด shell บน gateway ผ่าน Session Manager เทมเพลตไม่ได้เปิด SSH:

```bash
aws ssm start-session --region <AWS_REGION> --target <WireGuardGatewayInstanceId>
```

บน gateway ให้สร้าง keypair เก็บ private key ไว้ในไฟล์ที่จำกัดสิทธิ์:

```bash
umask 077
wg genkey > /tmp/wg.key
wg pubkey < /tmp/wg.key
```

คำสั่งสุดท้ายแสดง **public key** เก็บไว้ใช้ในขั้นตอนถัดไป

เก็บ private key ใน `WireGuardKeySecret` แล้วลบไฟล์ชั่วคราว แทนที่ placeholder ด้วย Region และค่า output `WireGuardKeySecretArn`:

```bash
jq -Rn --arg k "$(cat /tmp/wg.key)" '{privateKey:$k}' > /tmp/wg-secret.json
aws secretsmanager put-secret-value --region <AWS_REGION> \
  --secret-id <WireGuardKeySecretArn> --secret-string file:///tmp/wg-secret.json
shred -u /tmp/wg.key /tmp/wg-secret.json
```

เริ่ม daemon สคริปต์จะดึง image `vpn-daemon`, โหลด Secret เข้า tmpfs และเริ่มคอนเทนเนอร์:

```bash
sudo /opt/mango-gateway/start-daemon.sh
sudo docker exec mango-vpn-daemon wg show
```

`wg show` แสดง `wg0` พร้อม public key ที่คุณสร้าง ต่อไป บนเครื่องผู้ดูแลระบบ ให้ใส่ public key นั้นลงใน `WgServerPublicKey` ใน `parameters.json` แล้วอัปเดต stack ด้วย `--use-previous-template`:

```bash
aws cloudformation update-stack --region <AWS_REGION> --stack-name mango-vpn-prod \
  --use-previous-template --parameters file://deploy/aws-managed/parameters.json \
  --capabilities CAPABILITY_IAM
aws cloudformation wait stack-update-complete --region <AWS_REGION> --stack-name mango-vpn-prod
```

**จุดตรวจสอบ:** `wg show` แสดง `wg0` และ stack มี public key ใน `WgServerPublicKey` ทำขั้นนี้ให้เสร็จก่อนเพิ่มจำนวน API

## C2.6 เริ่ม API, seed admin และเริ่ม portal

เพิ่ม API เป็นหนึ่ง task คอนเทนเนอร์ของ API จะรัน database migration ตอนเริ่มทำงาน:

```bash
aws ecs update-service --region <AWS_REGION> --cluster <EcsClusterName> --service <ApiServiceName> --desired-count 1
aws ecs wait services-stable --region <AWS_REGION> --cluster <EcsClusterName> --services <ApiServiceName>
curl -s http://<AlbDnsName>/health
```

Seed admin คนแรกด้วย Fargate task แบบ one-off คำสั่งทีละขั้น รวมวิธีที่ไม่เขียนรหัสผ่านลงประวัติคำสั่ง อยู่ในหัวข้อ **Seed the first admin** ของ README จากนั้นเพิ่ม portal:

```bash
aws ecs update-service --region <AWS_REGION> --cluster <EcsClusterName> --service <PortalServiceName> --desired-count 1
aws ecs wait services-stable --region <AWS_REGION> --cluster <EcsClusterName> --services <PortalServiceName>
```

**จุดตรวจสอบ:** `curl` ได้การตอบสนองที่สุขภาพดีจาก API, seed task จบการทำงานสำเร็จ และ Portal เปิดได้ที่ `https://<AlbDnsName>` เมื่อกำหนดใบรับรอง ACM ไว้

## C2.7 ดาวน์โหลด ติดตั้ง และจับคู่ Windows Agent

1. เปิด `https://<AlbDnsName>` จาก Windows client ที่ IP อยู่ใน `AllowedWebCidr` และเข้าสู่ระบบด้วยบัญชีผู้ใช้ของบทบาทนั้น ทำ TOTP ให้เสร็จ ต้องตั้งใบรับรอง ACM สำหรับ origin นี้ก่อนจับคู่ Agent จากระยะไกล เพราะ Chromium PNA อาจบล็อกการเรียก loopback Agent จาก origin HTTP
2. จาก **Help** ดาวน์โหลด Windows Agent installer ผ่าน `/downloads/<ชื่อไฟล์>.exe` หรือคลิก **Download MANGO Agent Installer** ติดตั้ง `.exe` ให้เสร็จ
3. กลับไปที่ **VPN Connect** แล้วคลิก **Pair Agent (One Click)** (ภาษาไทย **จับคู่ Agent อัตโนมัติ**) จากนั้นคลิก **Connect VPN** Agent จะรับ connect ticket แบบใช้ครั้งเดียวผ่าน Portal
4. บน gateway ให้ยืนยันว่ามี peer ปรากฏ:

   ```bash
   sudo docker exec mango-vpn-daemon wg show
   sudo docker exec mango-vpn-daemon nft list table inet mango_vpn
   ```

Gateway จะแสดง peer และ allowed IP ของมัน อุโมงค์จริงจะมีก็ต่อเมื่อ agent ทำงานบนแล็ปท็อปและ WireGuard handshake สำเร็จ

## C2.8 ค่าใช้จ่ายและการล้างข้อมูล

Stack มีค่าใช้จ่ายจาก NAT gateway, ALB, อินสแตนซ์ gateway กับ Elastic IP, RDS, ECS tasks, พื้นที่ ECR และ Secrets Manager ตรวจสอบราคาปัจจุบันใน AWS Pricing Calculator

หากต้องการรื้อ stack ให้ทำตาม [Cleanup and Stack Deletion](../../en/deploy/aws-managed.md#cleanup-and-stack-deletion) ใน README ลำดับสำคัญ: ปรับ services เป็นศูนย์ ลบ image ใน ECR (เทมเพลตไม่ได้ตั้ง `EmptyOnDelete`) แล้วจึงลบ stack RDS จะเก็บ snapshot สุดท้ายไว้
