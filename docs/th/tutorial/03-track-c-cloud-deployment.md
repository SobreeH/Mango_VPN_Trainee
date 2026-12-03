> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/03-track-c-cloud-deployment.md) | **🇹🇭 ภาษาไทย**

← ก่อนหน้า: [Track B: ห้องแล็บ GNS3 จำลองคลาวด์](02-track-b-gns3-mock-cloud.md) | 📚 [สารบัญคู่มือ](README.md) | ถัดไป: [คู่มือการทดสอบระบบ](04-testing-playbook.md) →

# ☁️ Track C: การติดตั้งบน Cloud VM

Track C ติดตั้ง MANGO VPN บน Cloud VM จริง โดยใช้ **AWS EC2 ที่ติดตั้ง Ubuntu Server 24.04 LTS เป็นตัวอย่างหลัก** VM เครื่องเดียวรัน Docker Compose ทั้งชุด และใช้ Caddy ขอ HTTPS จาก Let's Encrypt อัตโนมัติ เหมาะสำหรับเดโมสด การทดลองใช้งาน และการติดตั้งขนาดเล็ก

> **ก่อนเริ่ม:** เตรียม Cloud VM, Docker Engine พร้อม Compose v2, Elastic IP และ Security Group ตามขั้นตอนในบทนี้ จากนั้นทำงานบน VM ในไดเรกทอรีของ repository

> **HTTPS สำคัญต่อ Chromium:** Portal เรียก Agent ในเครื่องที่ `http://127.0.0.1:47821` จึงต้องเปิดผ่าน HTTPS origin ที่เชื่อถือได้ Caddy ขอและต่ออายุใบรับรอง Let's Encrypt ให้อัตโนมัติผ่าน `sslip.io` หรือโดเมนจริง

## Track C (AWS EC2 จริง) กับ Track B (GNS3 Sandbox)

| หัวข้อ | Track C — AWS EC2 จริง | Track B — GNS3 Sandbox |
|---|---|---|
| **TLS และ Trust** | Caddy ขอใบรับรอง Let's Encrypt อัตโนมัติผ่าน `sslip.io` หรือโดเมนจริง ไม่ต้องใช้ Lab CA และไม่ต้องรัน `setup-windows.ps1` เพื่อติดตั้ง/Trust CA บน Windows | ใช้ Lab CA สำหรับ `vpn.mango.lab`; Windows client ต้อง Trust CA ก่อนเปิด Portal ผ่าน HTTPS |
| **เครือข่ายและ Firewall** | ใช้ AWS Security Group เปิด TCP `80`, TCP `443`, UDP `51820` และ TCP `22` แบบจำกัด IP หรือใช้ SSM พร้อม Elastic IP แทน MikroTik และ `host-pseudo-isp.sh` | ใช้ ISP router จำลอง, MikroTik และ pseudo-ISP บน GNS3 host |
| **DNS ของเป้าหมายทดสอบ** | ไม่มี `*.internal.mango.lab` จาก ISP router ให้เปิดเว็บเป้าหมายด้วย IP โดยตรง: `http://10.99.0.10/`, `http://10.20.0.10/`, `http://10.30.0.10/` | ISP router มี DNS ภายในสำหรับชื่อ `*.internal.mango.lab` และเปิดหน้าเป้าหมายด้วยชื่อดังกล่าวได้ |

---

## 1. ตารางผู้ให้บริการ Cloud ที่เทียบเท่ากัน

ขั้นตอนด้านล่างใช้ AWS EC2 แต่ไฟล์ compose เดียวกันใช้ได้กับผู้ให้บริการรายใดก็ได้ เลือกหนึ่งแถวแล้วแปลงการกระทำที่เฉพาะกับผู้ให้บริการนั้น

| ผู้ให้บริการ | อิมเมจที่เทียบเท่า | Firewall / Security Group | Static IP | การเข้าถึง SSH |
| --- | --- | --- | --- | --- |
| **AWS EC2** | Ubuntu Server 24.04 LTS (`t3.small` หรือ `t4g.small`) | Security Group ขาเข้า: TCP 80, TCP 443, UDP 51820, TCP 22 แบบจำกัด (หรือ SSM) | Elastic IP | SSH key pair หรือ SSM Session Manager |
| **DigitalOcean** | Ubuntu 24.04 Droplet | Cloud Firewall ขาเข้า: 80, 443, 51820/udp, 22 | Reserved IP | SSH key |
| **GCP Compute Engine** | Ubuntu 24.04 `e2-small` | กฎ VPC firewall: `tcp:80,443`, `udp:51820`, `tcp:22` แบบจำกัด | Static external IP | SSH ผ่านคอนโซลหรือ key |
| **Azure** | Ubuntu 24.04 `Standard_B1s` | Network Security Group ขาเข้า: 80, 443, 51820/udp, 22 แบบจำกัด | Static public IP | SSH key หรือ Bastion |
| **Linode / Akamai** | Ubuntu 24.04 `g6-nanode-1` | Cloud Firewall: 80, 443, 51820/udp, 22 | Reserved IP | SSH key |
| **Oracle Cloud Always Free** | Ubuntu 24.04 Ampere `VM.Standard.A1.Flex` | Security List / NSG: 80, 443, 51820/udp, 22 แบบจำกัด | Reserved public IP | SSH key |

## 2. จัดเตรียม VM และล็อก Security Group ให้แน่นหนา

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

## 3. ตั้งค่าโดเมนและ HTTPS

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

> เส้นทางที่ 3 เป็น**ทางถอยสำหรับ dev เท่านั้น** เนื่องจากเป็น origin `http://` ธรรมดา Chromium Private Network Access อาจบล็อกการเรียก Agent ในเครื่องของ Portal; สำหรับการใช้งานจริงให้ใช้ HTTPS จาก Let's Encrypt

## 4. เตรียม Docker, `.env.cloud` และเปิดใช้งาน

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

**สิ่งที่ควรเห็น:** `postgres`, `vpn-gateway`, `api`, `portal` และ `caddy` ทำงานอยู่ โดยบริการที่มี health check สามตัว (`postgres`, `vpn-gateway`, `api`) รายงาน `healthy` จากนั้นตรวจสอบ:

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

**ตรวจสอบหน้าเป้าหมายผ่าน HTTP IP โดยตรง:** เปิด `http://10.99.0.10/`, `http://10.20.0.10/` และ `http://10.30.0.10/` ในเบราว์เซอร์ หน้าเป้าหมายควรมีรูปแบบเฉพาะโซน ได้แก่ **Admin Infrastructure Console**, **Staff Internal Workspace** และ **Customer Shared Portal** ตามลำดับ การ์ด **Live VPN diagnostics** แสดง `Client VPN IP: 10.13.13.x` เมื่อ VPN เชื่อมต่อแล้ว

ใช้ตัวสลับโซนบนหน้าเว็บเพื่อตรวจนโยบาย: โซนที่อนุญาตเปิดหน้าได้ ส่วนโซนที่ถูกบล็อกจะแสดง overlay **403 — Not Authorized** หากพิมพ์ URL ของโซนที่ถูกบล็อกลงใน address bar โดยตรง การเชื่อมต่อควรหมดเวลาด้วย `ERR_CONNECTION_TIMED_OUT` (รวมถึง URL IP ทั้งสามข้างต้นเมื่อ role นั้นไม่มีสิทธิ์เข้าโซนนั้น) เพราะ Gateway ทิ้งทราฟฟิกที่นโยบายปฏิเสธ

## 5. Seed ADMIN และ (ทางเลือก) นโยบายเป้าหมายในคอนเทนเนอร์ `api`

อิมเมจ API รัน Prisma migration ตอนเริ่มทำงานและมี Seeder ที่คอมไพล์แล้ว (`Rain/admin/dist/seed.js` และ `Rain/admin/dist/seed-test-targets.js`) ดังนั้นคุณ Seed ภายในคอนเทนเนอร์ได้โดยไม่ต้องเปิดเผยพอร์ต PostgreSQL `5432`:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud exec \
  -e SEED_ADMIN_USERNAME=admin \
  -e SEED_ADMIN_PASSWORD='<Choose-12+-Char-Password>' \
  api node Rain/admin/dist/seed.js
```

หากคุณเปิดใช้ targets overlay ให้ Seed ชุดนโยบาย Track B ด้วย (ใช้เมทริกซ์ RBAC เดียวกับห้องแล็บ GNS3 ใน[บทที่ 02](02-track-b-gns3-mock-cloud.md)):

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml \
  -f deploy/cloud-vm/docker-compose.cloud-targets.yml \
  --env-file .env.cloud exec api node Rain/admin/dist/seed-test-targets.js
```

**สิ่งที่ควรเห็น:** `Seeded roles [ADMIN, STAFF, CUSTOMER] and ADMIN user "admin".` และเมื่อคุณ Seed นโยบายแล้ว `Seeded 12 Track B VPN policies.` ใช้รหัสผ่านยาวอย่างน้อย 12 ตัวอักษรและบันทึกไว้อย่างปลอดภัย

## 6. ดาวน์โหลด ติดตั้ง และจับคู่ Windows Agent ผ่านอินเทอร์เน็ต

บน Windows client ของผู้ใช้แต่ละบทบาท เปิด `https://<MANGO_DOMAIN>` และลงชื่อเข้าใช้ด้วยบัญชีของผู้ใช้นั้น จาก **Help** ดาวน์โหลด **Download MANGO Agent Installer** หรือใช้ URL `/downloads/<ชื่อไฟล์>.exe` ที่ลงทะเบียนไว้ เปิดไฟล์ `.exe` และทำขั้นตอนติดตั้งให้เสร็จ

กลับไปที่ Portal > **VPN Connect** แล้วคลิก **Pair Agent (One Click)** (ภาษาไทย **จับคู่ Agent อัตโนมัติ**) จากนั้นคลิก **Connect VPN** ไม่ต้องรัน `go run .` หรือกรอก pairing token ด้วยตนเอง

ตรวจสอบ handshake บน VM:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud \
  exec vpn-gateway wg show
```

**สิ่งที่ควรเห็น:** Peer `wg0` พร้อม Public Key ของ Client และ IP ที่จัดสรร (`10.13.13.2`) บน Windows ให้ตรวจอุโมงค์ `mango0` และ handshake ในแอป WireGuard for Windows หากคุณเปิดใช้ targets overlay ให้ทดสอบโซนขณะเชื่อมต่อ หากอุปกรณ์เดียวกันใช้หลายบัญชี ให้จัดการ fingerprint ตามขั้นตอนของระบบ ไม่ควรสมมติว่า Agent จะเพิ่ม suffix ต่อ username ให้อัตโนมัติ:

| บทบาทที่เชื่อมต่อ | `10.99.0.10` (admin) | `10.20.0.10` (staff) | `10.30.0.10` (customer) |
| --- | --- | --- | --- |
| ADMIN | ALLOW | ALLOW | ALLOW |
| STAFF | DENY | ALLOW | ALLOW |
| CUSTOMER | DENY | DENY | ALLOW |

## 7. ปิดระบบและล้างข้อมูล

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud down
```

เพิ่ม `-f deploy/cloud-vm/docker-compose.cloud-targets.yml` เมื่อ overlay ทำงานอยู่ **อย่า**เพิ่ม `-v` เว้นแต่คุณต้องการทำลาย Volume ของ PostgreSQL จากนั้นยกเลิกอินสแตนซ์ EC2 และหากคุณจัดสรรไว้ ให้**ปล่อย Elastic IP** เพื่อหยุดการคิดค่าบริการ

## 8. การเชื่อมต่อกับทรัพยากรส่วนตัวจริงใน AWS VPC (Real AWS VPC Private Resources)

เมื่อต้องการเข้าถึง EC2 หรือบริการส่วนตัวจริงใน VPC ให้สร้างนโยบาย (Policy) ใน Mango VPN ตาม CIDR จริงของ VPC เช่น `172.31.0.0/16` หรือ `10.x.0.0/16` แทนการใช้ `seed-test-targets.js` ซึ่งมีไว้สำหรับเป้าหมายทดสอบเท่านั้น

เนื่องจาก `vpn-gateway` ทำงานบน Docker bridge network (`mango-net`) Docker จะทำ NAT/masquerade ทราฟฟิกที่ส่งต่อออกไป โดยเครื่องเป้าหมายจะเห็นต้นทางเป็น private IP ของ EC2 gateway ดังนั้น Security Group ของเครื่องเป้าหมายใน VPC ต้องอนุญาต inbound จาก Security Group ของ EC2 gateway

หากต้องการให้เป้าหมายเห็น IP ต้นทาง WireGuard จริง (`10.13.13.x`) โดยไม่ผ่าน NAT ให้ปิด **Source/Destination Check** บน EC2 gateway และเพิ่ม return route `10.13.13.0/24` ชี้ไปยัง gateway ENI ใน VPC Route Table
