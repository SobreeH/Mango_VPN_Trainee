> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/03-track-c-cloud-deployment.md) | **🇹🇭 ภาษาไทย**

← ก่อนหน้า: [Track A: พัฒนาในเครื่อง](01-track-a-local-dev.md) | 📚 [สารบัญคู่มือ](README.md) | ถัดไป: [คู่มือการทดสอบระบบ](04-testing-playbook.md) →

# ☁️ Track C: การติดตั้งบน Cloud VM

Track C ติดตั้ง MANGO VPN v2 บน Cloud VM จริงเครื่องเดียว โดยใช้ **Docker Compose** รันสแต็กครบชุด (`postgres`, `headscale`, `api`, `portal`, `caddy`) และใช้ Caddy ขอ HTTPS จาก Let's Encrypt อัตโนมัติ เหมาะสำหรับเดโมสด การทดลองใช้งาน และการติดตั้งขนาดเล็ก

> **ก่อนเริ่ม:** เตรียม Cloud VM, Docker Engine พร้อม Compose v2 และ Security Group ตามขั้นตอนในบทนี้ จากนั้นทำงานบน VM ในไดเรกทอรีของ repository

> **HTTPS สำคัญ:** Caddy ขอและต่ออายุใบรับรอง Let's Encrypt ให้อัตโนมัติผ่าน `sslip.io` หรือโดเมนจริง

## 1. ตารางผู้ให้บริการ Cloud ที่เทียบเท่ากัน

| ผู้ให้บริการ | อิมเมจที่เทียบเท่า | Firewall / Security Group | Static IP | การเข้าถึง SSH |
| --- | --- | --- | --- | --- |
| **AWS EC2** | Ubuntu Server 24.04 LTS (`t3.small` หรือ `t4g.small`) | Security Group ขาเข้า: TCP 80, TCP 443, TCP 22 แบบจำกัด (หรือ SSM) | Elastic IP | SSH key pair หรือ SSM Session Manager |
| **DigitalOcean** | Ubuntu 24.04 Droplet | Cloud Firewall ขาเข้า: 80, 443, 22 | Reserved IP | SSH key |
| **GCP Compute Engine** | Ubuntu 24.04 `e2-small` | กฎ VPC firewall: `tcp:80,443`, `tcp:22` แบบจำกัด | Static external IP | SSH ผ่านคอนโซลหรือ key |
| **Azure** | Ubuntu 24.04 `Standard_B1s` | Network Security Group ขาเข้า: 80, 443, 22 แบบจำกัด | Static public IP | SSH key หรือ Bastion |
| **Linode / Akamai** | Ubuntu 24.04 `g6-nanode-1` | Cloud Firewall: 80, 443, 22 | Reserved IP | SSH key |
| **Oracle Cloud Always Free** | Ubuntu 24.04 Ampere `VM.Standard.A1.Flex` | Security List / NSG: 80, 443, 22 แบบจำกัด | Reserved public IP | SSH key |

## 2. จัดเตรียม VM และล็อก Security Group ให้แน่นหนา

- **AMI / อิมเมจ:** Ubuntu Server 24.04 LTS
- **ชนิดอินสแตนซ์:** `t3.small` (x86) หรือ `t4g.small` (Arm)
- **IMDSv2:** บังคับใช้ (HTTP tokens = required) อย่าอนุญาต IMDSv1
- **พื้นที่จัดเก็บ:** EBS/gp3 root volume แบบเข้ารหัส
- **กฎ Security Group ขาเข้า:** **เฉพาะ** เหล่านี้เท่านั้น
  - TCP `80` (Caddy HTTP + การท้าทายของ Let's Encrypt)
  - TCP `443` (HTTPS portal/API)
  - TCP `22` จำกัดเฉพาะ `/32` ของคุณเอง หรือละเว้นทั้งหมดแล้วใช้ AWS SSM

> ⚠️ **ห้ามเปิด `5432`, `4000` หรือ `8080` สู่อินเทอร์เน็ตเด็ดขาด** PostgreSQL, API และ Headscale อยู่ใน Docker network ส่วนตัว มีเพียง Caddy HTTP(S) เท่านั้นที่ถูกเผยแพร่ไปยัง Host ของ VM

## 3. ตั้งค่าโดเมนและ HTTPS

**เส้นทางที่ 1 - ค่าเริ่มต้นแบบไม่มีโดเมน (`sslip.io`)** หาก Public IP ของคุณคือ `198.51.100.24` ให้ตั้งค่า:

```sh
MANGO_DOMAIN=198-51-100-24.sslip.io
```

Caddy จะขอใบรับรองโดยอัตโนมัติเมื่อตั้งค่า `MANGO_DOMAIN` แล้วและพอร์ต `80`/`443` เข้าถึงได้

**เส้นทางที่ 2 - โดเมนที่กำหนดเอง** ชี้ `A` record สำหรับ `vpn.example.com` ไปยัง Public IP ของ VM แล้วตั้งค่า `MANGO_DOMAIN=vpn.example.com` Caddy จะขอ TLS จาก Let's Encrypt โดยอัตโนมัติ

**เส้นทางที่ 3 - ทางถอยแบบ HTTP (หากพอร์ต `80`/`443` ถูกบล็อก)** เปิดใช้บล็อก `:80` server ที่คอมเมนต์ไว้ใน `deploy/cloud-vm/Caddyfile` เริ่มสแต็ก แล้วเปิด SSH local port-forward:

```sh
ssh -L 8080:localhost:80 ubuntu@<VM_PUBLIC_IP>
```

> เส้นทางที่ 3 เป็น**ทางถอยสำหรับ dev เท่านั้น** สำหรับการใช้งานจริงให้ใช้ HTTPS จาก Let's Encrypt

## 4. เตรียม Docker, `.env.cloud` และเปิดใช้งาน

SSH เข้า VM และติดตั้ง Docker Engine + Compose v2:

```sh
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg git
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"     # ออกจากระบบแล้วเข้าใหม่
docker compose version
```

Clone repository:

```sh
git clone <your-repo-url> Mango_VPN_Trainee
cd Mango_VPN_Trainee
```

### 4.1 รัน `npm install` และสร้าง `.env`

```sh
npm install
npm run build
npm run env:init -- --output .env.cloud
```

### 4.2 ตั้งค่าตัวแปร Cloud ใน `.env.cloud`

เปิด `.env.cloud` แล้วตั้งค่าที่จำเป็นสำหรับ cloud:

```sh
MANGO_DOMAIN=198-51-100-24.sslip.io
HEADSCALE_PUBLIC_URL=https://<MANGO_DOMAIN>
CORS_ORIGIN=https://<MANGO_DOMAIN>
VITE_API_URL=https://<MANGO_DOMAIN>
```

สำหรับรูปแบบ same-origin ทั้ง `CORS_ORIGIN` และ `VITE_API_URL` ต่างก็เป็น `https://<MANGO_DOMAIN>`: เบราว์เซอร์เข้าถึง `/api` ผ่าน Caddy reverse proxy

> `npm run env:init` สร้าง Secret ทั้งหมดให้แล้ว แต่ `HEADSCALE_API_KEY` ยังต้องสร้างจาก Headscale หลังจากเริ่มคอนเทนเนอร์

### 4.3 เริ่มสแต็กและสร้าง HEADSCALE_API_KEY

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud up -d --build
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud ps
```

รอจน `headscale` รายงาน `healthy` แล้วสร้าง API key:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud \
  exec headscale headscale apikeys create
```

คัดลอก key แล้วใส่ใน `.env.cloud`:

```sh
HEADSCALE_API_KEY=<key ที่ได้>
```

แล้วรีสตาร์ท api เพื่อให้มันโหลด key ใหม่:

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud restart api
```

**สิ่งที่ควรเห็น:** `postgres`, `headscale`, `api`, `portal` และ `caddy` ทำงานอยู่ โดยบริการที่มี health check รายงาน `healthy`

### 4.4 Seed ADMIN

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud exec \
  -e SEED_ADMIN_USERNAME=admin \
  -e SEED_ADMIN_PASSWORD='<Choose-12+-Char-Password>' \
  api node Rain/admin/dist/seed.js
```

**สิ่งที่ควรเห็น:** `Seeded roles [ADMIN, STAFF, CUSTOMER] and ADMIN user "admin".` ใช้รหัสผ่านยาวอย่างน้อย 12 ตัวอักษรและบันทึกไว้อย่างปลอดภัย

### 4.5 ตั้งค่า HuJSON ACL Policy เริ่มต้น

Headscale ใช้ `policy.mode: database` ซึ่งหมายความว่า ACL policies จัดการผ่าน Headscale API โดย `Sobree/api` เป็นตัวจัดการนโยบายนี้ พอร์ทัลมี **HuJSON ACL Policy Editor** สำหรับแก้ไขนโยบายแบบ live โดยไม่ต้อง restart Headscale

### 4.6 ตั้งค่า Tailscale Subnet Router (`tag:router`)

Subnet Router คือ Node ที่โฆษณา internal corporate IP ranges เข้าไปใน tailnet ทำให้ Nodes อื่นที่เชื่อมต่อกับ tailnet สามารถเข้าถึงทรัพยากรส่วนตัวได้

```bash
tailscale up --login-server=https://<MANGO_DOMAIN> --authkey=<pre-auth-key-tag-router> --advertise-routes=10.0.0.0/8 --advertise-tags=tag:router
```

Admin อนุมัติ advertised routes ผ่าน Headscale CLI หรือ Admin API:

```bash
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud \
  exec headscale headscale routes enable --all
```

## 5. ติดตั้ง Tailscale บนอุปกรณ์ไคลเอนต์

ผู้ใช้ทุกบทบาทติดตั้ง **Tailscale app ทางการ** (Windows, macOS, Linux, iOS, Android) จากเว็บไซต์ tailscale.com หรือ app store ทางการ แล้วใช้ Pre-Auth Key จากพอร์ทัล:

1. ล็อกอินพอร์ทัลที่ `https://<MANGO_DOMAIN>` ด้วยบัญชีของคุณ
2. ไปที่ **VPN Connect** หรือ **Pre-Auth Keys**
3. สร้าง Pre-Auth Key (จะถูกผูกกับ Role Tag ของคุณอัตโนมัติ)
4. เปิด Tailscale app บนอุปกรณ์ แล้วใส่ Pre-Auth Key หรือรันคำสั่ง:

```bash
tailscale up --login-server=https://<MANGO_DOMAIN> --authkey=<your-pre-auth-key>
```

## 6. ตรวจสอบการเชื่อมต่อ

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud \
  exec headscale headscale nodes list
```

**สิ่งที่ควรเห็น:** รายการ Nodes ที่เชื่อมต่อแล้ว พร้อม Role Tags และสถานะออนไลน์

## 7. ปิดระบบและล้างข้อมูล

```sh
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud down
```

**อย่า**เพิ่ม `-v` เว้นแต่คุณต้องการทำลาย Volume ของ PostgreSQL จากนั้นยกเลิกอินสแตนซ์ EC2 และหากคุณจัดสรรไว้ ให้**ปล่อย Elastic IP** เพื่อหยุดการคิดค่าบริการ

---

**ถัดไป:** [04 คู่มือการทดสอบแบบทีละขั้นตอน](04-testing-playbook.md) →
