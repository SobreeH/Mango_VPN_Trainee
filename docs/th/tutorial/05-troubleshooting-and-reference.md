> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/05-troubleshooting-and-reference.md) | **🇹🇭 ภาษาไทย**

> 🏠 [สารบัญคู่มือ](README.md) › [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) › [01 Track A](01-track-a-local-dev.md) · [02 Track B](02-track-b-gns3-mock-cloud.md) · [03 Track C](03-track-c-cloud-deployment.md) · [04 การทดสอบ](04-testing-playbook.md) · **05 การแก้ไขปัญหา** · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)

---

# 05 · การแก้ไขปัญหา ข้อมูลอ้างอิงตัวแปรสภาพแวดล้อม และการปิดระบบ

ใช้บทนี้เมื่อขั้นตอนใดก็ตามใน Track ใดๆ ทำงานไม่ตรงกับหัวข้อ **สิ่งที่ควรเห็น** ค้นหาอาการในตารางแล้วทำตามวิธีแก้ ส่วนอ้างอิงท้ายบทรวบรวมตัวแปรสภาพแวดล้อมทั้งหมดที่คู่มือใช้ และส่วนการปิดระบบแสดงวิธีหยุดแต่ละ Track โดยไม่สูญเสียข้อมูลที่ต้องการเก็บไว้

---

## การแก้ไขปัญหา

| อาการ | ความหมายโดยทั่วไป | สิ่งที่ควรทำ |
|---|---|---|
| `502 Bad Gateway` ระหว่าง Connect, การสร้างหรือ sync นโยบาย หรือการเพิกถอน | API เข้าถึง gateway daemon ไม่ได้ หรือ daemon secret ไม่ตรงกัน | **Track A:** ตรวจว่า `npm run mock:daemon` ทำงานอยู่และฟังที่ `http://127.0.0.1:50051` และ `DAEMON_SHARED_SECRET` ใน `.env` ยาวอย่างน้อย 32 ตัวอักษร (ตัวจำลองจะไม่เริ่มทำงานหากไม่ผ่าน) **Track B และ C:** รัน `docker compose ps vpn-gateway` และรอจนขึ้น `healthy` รวมถึงตรวจว่า `DAEMON_SHARED_SECRET` ใน `.env` ที่รากตรงกับการตั้งค่าของ Compose และ API หากรัน `Sobree/vpn-daemon` แบบ Native บน Linux ให้หยุดคอนเทนเนอร์ `vpn-gateway` ของ Docker เพื่อให้พอร์ต `50051` ว่าง API ที่รันบน Host ใช้ `http://127.0.0.1:50051` ส่วนคอนเทนเนอร์ API ใช้ `http://vpn-gateway:50051` |
| Agent ตอบ `401 Unauthorized` / `INVALID_PAIRING_TOKEN` | เฉพาะการพัฒนา/ทดสอบ Track A: โทเคน mock หายไป พิมพ์ผิด หรือเปลี่ยนหลัง Agent รีสตาร์ต | Track A เท่านั้น: คัดลอก `PairingToken:` ล่าสุดจาก mock แล้วลองจับคู่ใหม่ ผู้ใช้ Windows ใน Track B/C ให้ติดตั้ง Agent จาก `/downloads/` และคลิก **Pair Agent (One Click)** โดยไม่กรอก token เอง |
| `403 FORBIDDEN_ORIGIN` | Origin ของเบราว์เซอร์ของพอร์ทัลไม่อยู่ใน allow-list ของ Agent | **Track A dev/test:** ใช้ `http://localhost:3000` (หรือ `http://127.0.0.1:3000`) และถ้ารัน Go Agent จาก source ให้ตรวจ `AGENT_ALLOWED_ORIGINS` ให้ตรงทุกตัวอักษร ห้ามใช้ Wildcard Origin **Track B/C:** เปิด Portal ด้วย HTTPS origin เดียวกับที่กำหนดให้ Agent; หากยังถูกปฏิเสธ ให้ตรวจการตั้งค่า origin ของ installer/Agent ตามวิธี Deploy ของ Track นั้น |
| `426 AGENT_VERSION_OUTDATED` หรือ `AGENT_VERSION_INACTIVE` | เวอร์ชันที่กำหนดให้ต้องใช้ใหม่กว่า Agent หรือเวอร์ชันนี้ถูก Deactivate ไปแล้ว | ใน **Agent Versions** ให้เปลี่ยนเวอร์ชันที่กำหนดให้เป็น optional ด้วย **Mark Optional** หรือเปิดใช้เวอร์ชันที่ถูกต้อง อย่า Deactivate เวอร์ชันที่กำลังทดสอบ |
| เวอร์ชัน Agent ถูกปฏิเสธสำหรับ platform ของคุณ | ค่า **Platform** ใน **Agent Versions** ไม่ตรงกับ OS ของ Host | ผู้ใช้ปลายทางทุกบทบาทใช้ Windows: เผยแพร่ `windows-x64` พร้อม URL ไปยัง installer `.exe` ที่มีอยู่ใต้ `/downloads/` ส่วน Linux/mock ใช้เฉพาะการพัฒนา/ทดสอบ Track A |
| `Device has been revoked` (HTTP `403`) | Agent กำลังเชื่อมต่อใหม่ด้วย device fingerprint ที่ถูกเพิกถอนถาวรแล้ว | ใช้ fingerprint ใหม่ที่ยังไม่ได้ใช้สำหรับอุปกรณ์ใหม่ ติดต่อผู้ดูแลหากเป็น Agent ที่ติดตั้งจริง หากกำลังทดสอบ mock ใน Track A ให้ตั้ง `AGENT_DEVICE_FINGERPRINT` ใหม่และเริ่ม `npm run mock:agent` อีกครั้ง |
| รายการ Devices แสดงคำต่อท้าย `-<username>` | การแยก fingerprint ของผู้ใช้แต่ละคนใน mock agent ทำงานตามที่ออกแบบไว้ | พฤติกรรมนี้เป็นของ mock ใน Track A เท่านั้น หากต้องการรีเซ็ต ให้ตั้ง `AGENT_DEVICE_FINGERPRINT` เป็นค่าฐานใหม่ (PowerShell `$env:...` หรือ Bash `export ...`) แล้วรีสตาร์ต mock |
| `RoleName` ไม่มีอยู่ หรือไม่พบตาราง `connect_tickets` | ฐานข้อมูลยังเป็น schema v1 หรือ migration เก่า การรีเซ็ตจะลบข้อมูลฐานข้อมูลในเครื่อง | หากคุณลบฐานข้อมูลในเครื่องได้อย่างปลอดภัย ให้รัน `npx prisma migrate reset --force --schema=Sobree/api/prisma/schema.prisma` แล้วรัน `npm run db:seed` พร้อมตัวแปรแอดมิน การรีเซ็ตนี้ทำลายข้อมูลฐานข้อมูลในเครื่องทั้งหมด |
| `Connect ticket has expired` (HTTP `401`) | ตั๋วใช้ได้ครั้งเดียวและมีอายุ 60 วินาที คุณรอนานเกินไป หรือตั๋วถูกใช้ไปแล้ว | คลิก **Connect VPN** อีกครั้งเพื่อขอตั๋วใหม่ |
| `docker info` แจ้ง `error during connect` (Windows) หรือ `Cannot connect to the Docker daemon` (Linux) (Track B และ C) | Engine ของ Docker Desktop หยุดทำงานหรือกำลังเริ่มต้น (Windows) หรือบริการ Docker Engine ไม่ทำงาน (Linux) | **Windows:** เปิด **Docker Desktop** รอจนแถบสถานะขึ้น **Engine running** แล้วลองใหม่ **Linux:** รัน `sudo systemctl start docker` หากพบ `permission denied` ให้รัน `sudo usermod -aG docker "$USER"` ออกจากระบบแล้วล็อกอินใหม่ จากนั้นลอง `docker info` อีกครั้ง |
| ไม่พบ `wireguard.exe` หรือ `wireguard.exe install failed` (Windows) | การพัฒนา/ทดสอบ Go Agent ใน Track A อาจไม่พบ WireGuard for Windows หรือสิทธิ์ที่จำเป็น | **Track A dev/test:** ตรวจว่าติดตั้ง WireGuard for Windows แล้ว เปิด Administrator PowerShell และอ่าน error ของ Go Agent ก่อนลองใหม่ ผู้ใช้จริงใน Track B/C ให้ใช้ Windows installer จาก `/downloads/` และไม่ต้องรัน `go run .` |
| `wg-quick up failed` หรือ `wg-quick: command not found` (Linux) | การพัฒนา/ทดสอบ Go Agent แบบ Linux ใน Track A ไม่มี `wireguard-tools` หรือสิทธิ์ที่จำเป็น | เฉพาะ Track A dev/test: ติดตั้ง `wireguard-tools`, `iproute2` และ `nftables` (ดู[บทที่ 00](00-overview-and-setup.md)) และทำตาม error ที่ Agent แสดง ผู้ใช้ทุกบทบาทใน Track B/C ใช้ Windows installer |
| `wg-quick` แจ้ง `resolvconf: command not found` (Linux) | การทดสอบแบบ Linux ใน Track A ต้องใช้ตัวจัดการ DNS สำหรับบรรทัด `DNS =` | เฉพาะ Track A dev/test: ติดตั้งตัวจัดการ DNS เช่น `openresolv` (`sudo apt install -y openresolv`) หรือใช้ `systemd-resolved` แล้วลองใหม่ ใน GNS3 Lab B2 ให้คง `WG_DNS=""` ว่างไว้ตามที่กำหนด |
| `mango0` หรือ WireGuard handshake ไม่ปรากฏ (Track B/C) | Windows Agent อาจยังไม่ได้ติดตั้ง/จับคู่ หรือ public key, endpoint หรือการเข้าถึง UDP ของ Gateway มีปัญหา | บน Windows ตรวจว่า Agent ติดตั้งแล้วและ Portal แสดง paired; เปิด WireGuard for Windows เพื่อตรวจ `mango0` และ handshake ตรวจ `WG_SERVER_PUBLIC_KEY`, `WG_SERVER_ENDPOINT` และการเข้าถึง UDP `51820` ที่ Gateway ตาม Track ที่ใช้ |
| provision แจ้งว่าไม่มี `virbr-gns3` หรือ pseudo-ISP เริ่มไม่ได้ (Track B1/B2) | ยังไม่ได้สร้าง persistent libvirt bridge | ทำ B0.2 ใน[บท tutorial 02](02-track-b-gns3-mock-cloud.md#b02-สร้าง-persistent-host-bridge-virbr-gns3) ให้เสร็จ: define/autostart/start `gns3-lab`, ตรวจ `ip -br link show virbr-gns3` และตรวจว่า default NAT `virbr0` ยังทำงานสำหรับ `oob-nat` |
| หลัง `build-lab-assets.sh --force-ca` แล้ว Portal B2 แสดง TLS error | Image `mango-gns3-alb-caddy:local` อาจยังบรรจุ certificate/CA ชุดก่อนหน้า และ Windows VMs ยัง trust CA เก่า | รัน `./deploy/gns3/build-images.sh` ใหม่เพื่อ rebuild image ที่เกี่ยวข้อง แล้ว trust CA ใหม่บน Windows VM ของโปรเจกต์ที่ใช้งานทุกเครื่อง |
| SSH ไป `ec2-wg-gateway` ไม่ได้ (Track B2) | ยังหา OOB address บน `virbr0` ไม่พบ หรือ cloud-init ยังไม่เสร็จ | รอ cloud-init แล้วใช้ `ip neigh show dev virbr0` กรอง `192.168.122.x`; หากยังไม่มี ให้ดู `/var/lib/libvirt/dnsmasq/virbr0.status` หรือ `ip -br addr` ใน GNS3 telnet console แล้วส่ง IP ให้ `./deploy/gns3/sync-lab.sh b2 <IP>` |
| บัญชี, TOTP หรือ Agent จาก B1 ใช้ใน B2 ไม่ได้ | B1 และ B2 เป็น **คนละโปรเจกต์** มี Windows VMs, routers, targets และฐานข้อมูลแยกกัน | ทำ CA trust, ติดตั้ง/จับคู่ Agent, TOTP enrollment และสร้าง `staff01`/`client01` แยกในแต่ละ lab; รันได้ครั้งละหนึ่งโปรเจกต์เพราะใช้ `203.0.113.0/24` ร่วมกัน |
| พอร์ทัลที่ `http://` ระยะไกลเข้าถึง Agent ไม่ได้ | Private Network Access ของเบราว์เซอร์บล็อกหน้าที่ไม่ได้อยู่ในเครื่องจากการเรียก `127.0.0.1:47821` | ใช้ `http://localhost:3000` สำหรับงานในเครื่อง เชื่อถือใบรับรอง Internal CA ของ Caddy สำหรับ `https://vpn.mango.lab` ใน[บทที่ 02](02-track-b-gns3-mock-cloud.md) หรือให้บริการ Track C ผ่าน HTTPS (`<IP>.sslip.io` / โดเมนกำหนดเอง / ACM / SSH tunnel) ตาม[บทที่ 03](03-track-c-cloud-deployment.md) |
| ไคลเอนต์ GNS3 เข้าถึงโซนเป้าหมายได้ก่อนเชื่อมต่อ (Track B) | ISP router มี route เพิ่มเติม หรือขาด forward filter หรือเริ่ม lab จากโปรเจกต์เก่า | เปิด console ของ `isp-a-router` หรือ `isp-b-router` ใน GNS3 แล้วล็อกอินด้วยชื่อ `admin` รหัสผ่านคือ `mikrotik_admin_password` ใน `deploy/gns3/.local/lab-secrets.json` รัน `/ip route print` ควรแสดงเฉพาะ route ที่เชื่อมต่ออยู่และ default route `0.0.0.0/0` ผ่าน `203.0.113.1` โดยไม่มี `10.13.13.0/24`, `10.99.0.0/24`, `10.20.0.0/16` หรือ `10.30.0.0/24` รัน `/ip firewall filter print` เพื่อยืนยันว่ามี forward drop สำหรับ `10.0.0.0/8` และ `172.16.0.0/12` ฝั่ง WAN และ `/ip dns static print` เพื่อตรวจชื่อของ lab หากไม่ตรง ให้ใช้ `python3 deploy/gns3/provision-gns3-lab.py --lab <b1\|b2> --configure-routers` เพื่อตั้งค่าใหม่ หากโปรเจกต์ล้าสมัย ให้ใช้ `--recreate` |
| เป้าหมาย GNS3 timeout แม้ WireGuard เชื่อมต่อแล้ว (Track B) | ไม่มี return route บน `vpc-router` (หรือบน `aws-igw` ใน Lab 2) หรือมีกฎ firewall ทิ้งทราฟฟิก | บน `vpc-router` รัน `/ip route print` ใน RouterOS console ต้องมี `10.13.13.0/24` ผ่าน `172.28.0.2` (Lab 2 ต้องมี `10.50.0.0/16` ผ่าน `172.28.0.2` ด้วย) `vpc-router` ไม่มีกฎ firewall ใน Lab 2 ให้ตรวจ `aws-igw` ด้วย `/ip route print`, `/ip firewall filter print` และ `/ip firewall nat print` ซึ่งควรตรงกับ `aws-igw.rsc` หาก route หรือกฎไม่ตรง ให้ใช้ `python3 deploy/gns3/provision-gns3-lab.py --lab <b1\|b2> --configure-routers` จากนั้นตรวจ `nft list table inet mango_vpn` ภายในคอนเทนเนอร์ gateway (`mango-b1-vpn-gateway` หรือ `mango-b2-vpn-gateway`) รัน `./deploy/gns3/sync-lab.sh <b1\|b2>` อีกครั้งหากการตั้งค่า gateway ล้าสมัย |
| Caddy ออกใบรับรอง Let's Encrypt บน `sslip.io` หรือโดเมนกำหนดเองไม่สำเร็จ (Track C1) | พอร์ต `80` หรือ `443` ถูกบล็อกใน Security Group ของคลาวด์ หรือ DNS ชี้ไปยัง IP ผิด | อนุญาต TCP ขาเข้า `80` และ `443` ใน Security Group ของ VM ยืนยันว่า `MANGO_DOMAIN` resolve ไปยัง IP สาธารณะของ VM หรือใช้ SSH tunnel + fallback พอร์ต `:80` ตามที่ระบุใน `deploy/cloud-vm/Caddyfile` |
| สแต็ก AWS แบบ Managed ไม่สามารถเริ่ม API task หรือ Gateway ทิ้งทราฟฟิกที่ส่งต่อ (Track C2) | `TotpEncryptionSecret` ยังเป็นค่า placeholder, `ApiDesiredCount` ถูกตั้งเป็น `1` ก่อนที่จะ push image ECR หรือ `SourceDestCheck` ยังเปิดอยู่ | กรอก `TotpEncryptionSecret` (`openssl rand -hex 32`) และ `WireGuardKeySecret` ก่อน push image ECR ทั้ง 3 รายการ แล้วจึงตั้ง `ApiDesiredCount=1` และ `PortalDesiredCount=1` ตั้งค่า `SourceDestCheck: false` บน `WireGuardGatewayInstance` และ `VpnReturnRoute` (`10.13.13.0/24`) ใน `PrivateRouteTable` |
| Agent แสดง `Agent Unreachable` | ไม่มี process ของ Agent ฟังอยู่บนพอร์ต loopback | ผู้ใช้ Windows: ตรวจว่า Agent installer ติดตั้งและ Agent กำลังทำงานอยู่ แล้วลอง **Refresh** ใน Portal; หากยังไม่สำเร็จ ให้ตรวจพอร์ต `47821` ด้วย `netstat -ano \| findstr 47821` บน Windows สำหรับ Track A mock ให้ตรวจว่า `npm run mock:agent` ยังทำงานอยู่ |
| API ล้มเหลวตอนเริ่มทำงานด้วย error ว่าตัวแปรที่จำเป็นหายไป | ไม่มีไฟล์ `.env` หรือ Secret ที่จำเป็นไม่ถูกต้อง | ตรวจว่า `DATABASE_URL`, `JWT_SECRET`, `REFRESH_SECRET` และ `DAEMON_SHARED_SECRET` ถูกตั้งค่า Secret สามตัวต้องยาวอย่างน้อย 32 ตัวอักษรแต่ละตัว และ `TOTP_ENCRYPTION_KEY` ต้องเป็นเลขฐานสิบหก 64 ตัวพอดี |

---

## ข้อมูลอ้างอิงตัวแปรสภาพแวดล้อม

ค่าทั้งหมดมาจาก `.env` ที่รากของโปรเจกต์ (สร้างด้วย `npm run env:init`) เว้นแต่แถวจะระบุไว้เป็นอย่างอื่น ตั้งค่าหรือ export ตัวแปรเฉพาะในเทอร์มินัลที่ต้องการใช้งานเท่านั้น

### ฐานข้อมูลและ API

| ตัวแปร | ค่าเริ่มต้นหรือตัวอย่าง | ถูกใช้โดย |
|---|---|---|
| `POSTGRES_USER` | `mango` | PostgreSQL แบบฝังตัว, Docker `postgres` |
| `POSTGRES_PASSWORD` | สร้างอัตโนมัติ | PostgreSQL แบบฝังตัว, Docker `postgres` |
| `POSTGRES_DB` | `mangovpn` | PostgreSQL แบบฝังตัว, Docker `postgres` |
| `POSTGRES_PORT` | `15432` (พอร์ต Host สำหรับ `5432` ของคอนเทนเนอร์) | Compose |
| `DATABASE_URL` | `postgresql://mango:<password>@localhost:15432/mangovpn?schema=public` | Prisma, API ที่รันบน Host ถ้าใช้ `.env` ให้ปล่อยไว้ไม่ตั้งค่าในเทอร์มินัลที่รัน `dev:api` |
| `JWT_SECRET`, `REFRESH_SECRET` | สร้างอัตโนมัติ ยาวอย่างน้อย 32 ตัวอักษร | API |
| `TOTP_ENCRYPTION_KEY` | สร้างอัตโนมัติ เลขฐานสิบหกพอดี 64 ตัว | API |
| `DAEMON_SHARED_SECRET` | สร้างอัตโนมัติ ยาวอย่างน้อย 32 ตัวอักษร | API, gateway daemon, mock daemon |
| `NODE_ENV`, `PORT`, `API_PORT` | พอร์ต API `4000` | API |
| `CORS_ORIGIN` | `http://localhost:3000` | API |

### การ Seed (ตั้งค่าต่อคำสั่ง แล้วค่อยยกเลิก)

| ตัวแปร | วัตถุประสงค์ |
|---|---|
| `SEED_ADMIN_USERNAME` | ชื่อผู้ใช้ของบัญชี ADMIN คนแรก (`admin` ในคู่มือนี้) |
| `SEED_ADMIN_PASSWORD` | รหัสผ่าน อย่างน้อย 12 ตัวอักษร จะไม่ถูกแสดงออกมา |
| `SEED_ADMIN_EMAIL` | ไม่บังคับ ค่าเริ่มต้นคือ `<username>@mangovpn.local` |

### Gateway และ WireGuard

| ตัวแปร | ค่าเริ่มต้นหรือตัวอย่าง | ถูกใช้โดย |
|---|---|---|
| `WG_INTERFACE` | `wg0` | Gateway |
| `WG_LISTEN_PORT` | `51820` (UDP) | Gateway |
| `WG_GATEWAY_CIDR` | `10.13.13.1/24` | Gateway |
| `WG_DNS` | `1.1.1.1` | คอนฟิกฝั่งไคลเอนต์ |
| `WG_SERVER_ENDPOINT` | `127.0.0.1:51820` | API (ส่งให้ Agent) |
| `WG_PRIVATE_KEY` | สร้างอัตโนมัติ | เฉพาะ Gateway เก็บเป็นความลับ |
| `WG_SERVER_PUBLIC_KEY` | สร้างอัตโนมัติ | API และ Agent |
| `VPN_DAEMON_URL` | `http://127.0.0.1:50051` (API ที่รันบน Host) | API |

### พอร์ทัล

| ตัวแปร | ค่าเริ่มต้น | ถูกใช้โดย |
|---|---|---|
| `VITE_API_URL` | `http://localhost:4000` | พอร์ทัล |
| `VITE_AGENT_URL` | `http://127.0.0.1:47821` | พอร์ทัล |
| `PORTAL_PORT` | `3000` | พอร์ต Host ของพอร์ทัลใน Compose |

### Agent บนเครื่อง (ค่าพัฒนา/ทดสอบ Track A หรือ Build Agent)

ตัวแปรเหล่านี้เกี่ยวข้องกับการพัฒนา/ทดสอบ Track A หรือ Build Agent เท่านั้น ผู้ใช้จริงทุกบทบาทติดตั้ง `.exe` จาก `/downloads/` และจับคู่ผ่าน Portal ไม่ต้องกำหนด environment variables เหล่านี้ด้วยตนเอง

| ตัวแปร | ตัวอย่าง | วัตถุประสงค์ |
|---|---|---|
| `AGENT_LISTEN_ADDR` | `127.0.0.1:47821` | Address แบบ Loopback ที่ Agent รับฟัง |
| `AGENT_ALLOWED_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000,http://localhost:3090,http://127.0.0.1:3090` | Origin ของเบราว์เซอร์ที่คั่นด้วยคอมมา ห้ามใช้ Wildcard |
| `AGENT_PAIRING_TOKEN` | ข้อความส่วนตัวใดก็ได้ | โทเคนจับคู่ หากไม่ตั้งค่า Go agent จะสร้างให้ตอนเริ่มทำงาน |
| `API_URL` | `http://localhost:4000` | Control Plane API ที่ Agent เรียกใช้ |
| `AGENT_DEVICE_FINGERPRINT` | `mock-device-02` | แทนที่ตัวตนอุปกรณ์ในการทดสอบ mock; mock ใน Track A อาจเพิ่ม `-<username>` เมื่อพอร์ทัลส่ง dev-user hint |
| `AGENT_PLATFORM` | `windows-x64` | แทนที่การตรวจจับ platform ในการพัฒนา/ทดสอบ Agent |

### ทดสอบ (ภาคผนวก Track B)

| ตัวแปร | วัตถุประสงค์ |
|---|---|
| `TEST_HARNESS_PORT` | พอร์ตของ Role Harness บน localhost (ค่าเริ่มต้น `3090`) ดู[บทที่ 06](06-appendix-local-docker-smoke-test.md) |

---

## การปิดระบบอย่างถูกต้อง

หยุดส่วนต่างๆ ตามลำดับนี้: โปรเซสที่ทำงานอยู่ด้านหน้าก่อน จากนั้นคอนเทนเนอร์หรือ Stack บนคลาวด์ กด Ctrl+C ในแต่ละเทอร์มินัลเพื่อหยุดโปรเซสนั้น

### Track A

1. ในทุกเทอร์มินัลที่รัน `npm run mock:agent`, `npm run mock:daemon`, `npm run dev:api` หรือ `npm run dev:portal` ให้กด **Ctrl+C** หนึ่งครั้ง
2. ในเทอร์มินัลที่รัน `npm run db:start` ให้กด **Ctrl+C** เป็นลำดับสุดท้าย ซึ่งจะหยุด PostgreSQL แบบฝังตัว
3. รัน `npm run db:reset-local` **เฉพาะเมื่อ**คุณต้องการลบข้อมูลในเครื่องทั้งหมด คำสั่งจะลบ `.local/postgres` จึงควรรันหลังจาก PostgreSQL หยุดแล้วเท่านั้น

**สิ่งที่ควรเห็น:** โปรเซสแต่ละตัวหยุดและ prompt กลับมา Track A ไม่มีบริการ Docker ที่ต้องหยุด

### Track B (GNS3)

Track B มีสองโปรเจกต์แยกกัน: B1 (`Mango-VPN-TrackB1-SingleEC2`) และ B2 (`Mango-VPN-TrackB2-AWS-VPC`) โดยแต่ละโปรเจกต์มี Windows VMs, routers, zone targets และฐานข้อมูลของตนเอง แต่ใช้ host bridge `virbr-gns3` และ IP plan `203.0.113.0/24` ร่วมกัน จึงเปิดได้ครั้งละหนึ่งโปรเจกต์เท่านั้น ก่อนสลับ lab ให้คลิก **Disconnect** ใน Portal บน clients เพื่อให้ API และ Gateway ลบ Peer ออกอย่างถูกต้อง จากนั้น:

1. หยุดโปรเจกต์ที่กำลังทำงานใน GNS3 GUI ก่อนเปิดอีกโปรเจกต์ หากต้องการเพียงสลับ B1/B2 ให้คง `virbr-gns3` และ pseudo-ISP ไว้
2. เมื่อหยุดใช้งาน Track B ทั้งหมดแล้ว ให้ถอด pseudo-ISP ออกจาก Host: `sudo ./deploy/gns3/host-pseudo-isp.sh down` คำสั่งนี้ลบตาราง nftables `mango_pseudo_isp`, ที่อยู่ `203.0.113.1/24` บน `virbr-gns3` และ TAP `mango-inet0`
3. ลบ `deploy/gns3/.local/` เมื่อไม่ต้องการ lab ทั้งสองแล้ว โฟลเดอร์นี้เก็บ Lab CA key, server certificate, SSH key และ credentials ที่ provision สร้างไว้

เอกสารอ้างอิง lab ฉบับเต็มอยู่ใน [เอกสารอ้างอิง GNS3](../deploy/gns3.md)

### Track C1 (VM คลาวด์เครื่องเดียว)

จากรากของโปรเจกต์บน VM ให้หยุดและลบคอนเทนเนอร์ โดยคงฐานข้อมูล Volume ไว้:

```bash
docker compose -f deploy/cloud-vm/docker-compose.cloud.yml --env-file .env.cloud down
```

หากคุณเริ่ม overlay `deploy/cloud-vm/docker-compose.cloud-targets.yml` ให้เพิ่ม `-f deploy/cloud-vm/docker-compose.cloud-targets.yml` ด้วย อย่าเพิ่ม `-v` เว้นแต่คุณต้องการลบ Volume ของ PostgreSQL อย่างตั้งใจ

**สิ่งที่ควรเห็น:** Compose รายงานว่าคอนเทนเนอร์หยุดและถูกลบแล้ว Named volume ของ PostgreSQL ยังคงอยู่

### Track C2 (สแต็ก AWS แบบ Managed)

ทำตามหัวข้อ [Cleanup and Stack Deletion](../../en/deploy/aws-managed.md#cleanup-and-stack-deletion) ใน `deploy/aws-managed/README.md` โดยสรุปคือ:

1. ปรับบริการ API และ portal ให้เหลือ `0`
2. ลบ image ใน ECR repository `api`, `portal` และ `vpn-daemon` เทมเพลตไม่ได้ตั้งค่า `EmptyOnDelete` CloudFormation จึงลบ repository ที่ยังมี image ไม่ได้
3. ลบ Stack ด้วย `aws cloudformation delete-stack --stack-name mango-vpn-prod` แล้วรอจน `stack-delete-complete`

RDS ใช้ `DeletionPolicy: Snapshot` CloudFormation จึงเก็บ snapshot สุดท้ายไว้ ลบ snapshot นั้นเองหากไม่ต้องการแล้ว

**สิ่งที่ควรเห็น:** Stack ไปถึงสถานะ `DELETE_COMPLETE` snapshot ของ RDS ยังคงอยู่จนกว่าคุณจะลบเอง

### ภาคผนวก: Docker Smoke Test ในเครื่อง

หยุดสแต็ก Docker ด้วยสคริปต์ที่ตรงกัน อย่าใช้ `docker compose down` ธรรมดากับสแต็ก test-target เพราะคำสั่งนั้นไม่รวม `docker-compose.test-targets.yml`:

```bash
npm run docker:test-targets:down
```

สำหรับสแต็กปกติ ให้รัน `docker compose down` จากรากของโปรเจกต์ Named volume จะถูกเก็บไว้ อย่ารัน `docker compose down -v` เว้นแต่คุณตั้งใจจะลบข้อมูลฐานข้อมูลที่จัดเก็บไว้

**สิ่งที่ควรเห็น:** Compose ลบคอนเทนเนอร์ออก Named volume ยังคงอยู่

---

**กลับไป:** [สารบัญคู่มือ](README.md) · **เริ่มใหม่:** [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md)

> 🏠 [สารบัญคู่มือ](README.md) › [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) › [01 Track A](01-track-a-local-dev.md) · [02 Track B](02-track-b-gns3-mock-cloud.md) · [03 Track C](03-track-c-cloud-deployment.md) · [04 การทดสอบ](04-testing-playbook.md) · **05 การแก้ไขปัญหา** · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)
