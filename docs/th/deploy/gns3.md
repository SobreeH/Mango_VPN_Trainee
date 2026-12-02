> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/deploy/gns3.md) | **🇹🇭 ภาษาไทย**
>
> คู่มือทำตามทีละขั้น: [Track B: ห้องแล็บ GNS3 จำลองคลาวด์ (B1 และ B2)](../tutorial/02-track-b-gns3-mock-cloud.md)

# เอกสารอ้างอิง GNS3 สำหรับ Track B

เอกสารนี้เป็น technical reference แบบย่อสำหรับ GNS3 Track B ซึ่งประกอบด้วย **สองโปรเจกต์ที่แยกจากกัน** ใช้บท [02 Track B](../tutorial/02-track-b-gns3-mock-cloud.md) สำหรับขั้นตอน setup และ onboarding Windows แบบเต็ม

## สองโปรเจกต์ GNS3 และขอบเขต Shared/Separate

| Lab | Project name | Selector | ขนาด | รูปแบบ Cloud |
|---|---|---|---|---|
| B1 | `Mango-VPN-TrackB1-SingleEC2` | `--lab b1` (alias `c1`) | 15 nodes, 14 links | `cloud-ec2-server` เครื่องเดียวรัน `mango-b1-postgres`, `mango-b1-vpn-gateway`, `mango-b1-api`, `mango-b1-portal`, `mango-b1-caddy` ผ่าน Docker Compose |
| B2 | `Mango-VPN-TrackB2-AWS-VPC` | `--lab b2` (alias `c2`) | 22 nodes, 21 links | `aws-igw`, `pub-sw`, `aws-alb`, `ec2-wg-gateway`, `priv-sw`, `ecs-api`, `ecs-portal`, `rds-postgres` |

**แยกต่อโปรเจกต์:** แต่ละ lab มีสำเนา MikroTik routers, Ethernet switches, linked-clone Windows VMs (`admin-win11`, `client-win11`, `staff-win10`), zone target nodes และฐานข้อมูลของตนเอง (`mango-b1-postgres` เทียบกับ `rds-postgres`) การ trust CA, install/pair Agent, สร้าง `staff01`/`client01` และ TOTP enrollments ในโปรเจกต์หนึ่งไม่ส่งต่อไปอีกโปรเจกต์

**ใช้ร่วมกันบน Linux host:** bridge `virbr-gns3` (`203.0.113.1/24`), TAP `mango-inet0`, `mango_pseudo_isp` nftables NAT จาก `deploy/gns3/host-pseudo-isp.sh`, IP plan `203.0.113.0/24`, artifacts ใน `deploy/gns3/.local/` และ QEMU base images/seed ISOs ใน `~/GNS3/images/QEMU/` ทั้งสอง lab ใช้ public IP เดียวกัน จึงรันได้ครั้งละหนึ่งโปรเจกต์; provisioner ปิดโปรเจกต์ `Mango-VPN-*` อื่นก่อน provisioning

## โทโพโลยี, interfaces และ address plan

### ISP และ Windows clients (สร้างสำเนาในแต่ละโปรเจกต์)

| Node | Interface / address | รายละเอียด |
|---|---|---|
| `host-isp` | GNS3 Cloud เชื่อม `virbr-gns3` | ต่อ pseudo-ISP บน host เข้ากับ lab |
| `internet-sw` | `203.0.113.0/24` | Public segment ของ lab |
| `oob-nat` | GNS3 NAT | Out-of-band management สำหรับ cloud VMs |
| `isp-a-router` | `ether1` `203.0.113.21`; `ether2` `192.168.10.1/24` | DHCP `192.168.10.50-150`, NAT, forward filter และ static DNS; config `mikrotik/isp-a.rsc` |
| `isp-a-sw` | L2 switch | ต่อ `isp-a-router`, `admin-win11`, `client-win11` |
| `isp-b-router` | `ether1` `203.0.113.22`; `ether2` `192.168.20.1/24` | DHCP `192.168.20.50-150`, NAT, forward filter และ static DNS; config `mikrotik/isp-b.rsc` |
| `isp-b-sw` | L2 switch | ต่อ `isp-b-router`, `staff-win10` |
| `admin-win11` | DHCP จาก `192.168.10.0/24` | Windows 11 `tiny11-lite`, role ADMIN |
| `client-win11` | DHCP จาก `192.168.10.0/24` | Windows 11 `tiny11-lite`, role CLIENT |
| `staff-win10` | DHCP จาก `192.168.20.0/24` | Windows 10 Edu/Pro, role STAFF |

ทั้ง `isp-a-router` และ `isp-b-router` resolve ชื่อเหล่านี้สำหรับ clients:

| DNS name | Address |
|---|---|
| `vpn.mango.lab` | `203.0.113.10` (B1 server หรือ B2 ALB VIP) |
| `admin.internal.mango.lab` | `10.99.0.10` |
| `staff.internal.mango.lab` | `10.20.0.10` |
| `client.internal.mango.lab` | `10.30.0.10` |

### Zone web apps

แต่ละ zone target เป็น Nginx container (`mango-gns3-target` สร้างจาก `deploy/gns3/images/target/`) เมื่อเริ่มทำงาน `setup-target-node.sh` จะคัดลอกหน้าของโซนนั้นจาก `test-targets/sites/<zone>/index.html` และเสิร์ฟพร้อม `/health.json` บนพอร์ต 80 และ 443 หน้าเหล่านี้เป็นเว็บแอปภายในที่ใช้ตรวจสอบด้วยสายตาใน Microsoft Edge ผ่าน HTTP

| โซน (`ZONE`) | ชื่อหน้า (title) | URL ภายใน | Address | สีหลักของหน้า | ป้าย | บทบาทที่เข้าได้ |
|---|---|---|---|---|---|---|
| `admin` | Admin Infrastructure Console | `http://admin.internal.mango.lab/` | `10.99.0.10` | Rose (`#fb7185`) | `ADMIN ONLY` | ADMIN |
| `staff` | Staff Internal Workspace | `http://staff.internal.mango.lab/` | `10.20.0.10` | Amber (`#f59e0b`) พร้อมไฮไลต์ Sky (`#38bdf8`) | `ADMIN + STAFF` | ADMIN, STAFF |
| `client` | Client Shared Portal | `http://client.internal.mango.lab/` | `10.30.0.10` | Emerald (`#34d399`) พร้อมไฮไลต์ Teal (`#2dd4bf`) | `ALL VPN ROLES` | ADMIN, STAFF, CLIENT |

ทุกหน้ามีแบนเนอร์ **Connected via Mango VPN** (ข้อความคงที่ "WireGuard tunnel is active" ไม่ได้แสดง IP), ตัวสลับโซนข้ามโซนบนแถบด้านบน และการ์ด **Live VPN diagnostics** ที่มีช่อง **Tunnel IP** ค่านี้คือ client VPN IP ตามที่ target เห็น Nginx ใส่ลงใน HTML ตั้งแต่แรก และสคริปต์รีเฟรชจาก `/health.json` (`clientVpnIp`) ตอนโหลดหน้าและเมื่อคลิก **Refresh Status** โซนที่ถูกปฏิเสธมีพฤติกรรมต่างกันตามวิธีเข้าถึง:
- พิมพ์ URL ใน address bar: nftables ทิ้งแพ็กเก็ต เบราว์เซอร์แสดง `ERR_CONNECTION_TIMED_OUT`
- คลิกจากตัวสลับโซน: การตรวจ `/health.json` ของ target (รอสูงสุด 2.2 วินาที) ล้มเหลว หน้าจึงแสดง overlay **403 — Not Authorized** ที่ระบุว่าโซนนั้นจำกัดให้ **ADMIN only** หรือ **ADMIN and STAFF only** และแจ้งว่าถูกบล็อกโดย Mango VPN zero-trust WireGuard firewall

### B1: Cloud และ VPC

| Node | Interfaces / address | หน้าที่ |
|---|---|---|
| `cloud-ec2-server` | `eth0` `203.0.113.10`; `eth1` `172.28.0.2/24`; `eth2` DHCP ผ่าน `oob-nat` | Docker Compose network `172.29.0.0/24`; containers `mango-b1-caddy`, `mango-b1-portal`, `mango-b1-api`, `mango-b1-postgres`, `mango-b1-vpn-gateway` (`172.29.0.10`) |
| `vpc-router` | `ether1` `172.28.0.1/24`; `ether2` `10.99.0.1/24`; `ether3` `10.20.0.1/16`; `ether4` `10.30.0.1/24` | `mikrotik/vpc-b1.rsc`; routes VPN client return path through `172.28.0.2` |
| `target-admin` | `10.99.0.10/24` | Admin zone |
| `target-staff` | `10.20.0.10/16` | Staff zone |
| `target-client` | `10.30.0.10/24` | Client zone |

### B2: AWS Split-VPC และ VPC

| Node | Interfaces / address | หน้าที่ |
|---|---|---|
| `aws-igw` | `ether1` `203.0.113.2` พร้อม VIP `.10` (ALB) และ `.20` (WG EIP); `ether2` `10.50.1.1/24`; `ether3` `10.50.10.1/24`; `ether4` `172.28.0.2/24` | `mikrotik/aws-igw.rsc`; NAT สำหรับ ALB/WG และ filter `vpc-internet-egress` |
| `pub-sw` | `10.50.1.0/24` | Public subnet switch |
| `aws-alb` | `10.50.1.10` | Caddy ALB stand-in; TLS ที่ `vpn.mango.lab`, ส่ง `/api/*` และ `/health` ไป `10.50.10.11:4000`, เส้นทางอื่นไป `10.50.10.12:3000` |
| `ec2-wg-gateway` | `eth0` `10.50.1.20`; `eth1` `oob-nat` | รัน `mango-b2-vpn-gateway` ที่ `172.29.0.10`; OOB SSH IP มาจาก `virbr0` |
| `priv-sw` | `10.50.10.0/24` | Private subnet switch |
| `ecs-api` | `10.50.10.11` | API node; `SEED_ON_BOOT=true` |
| `ecs-portal` | `10.50.10.12` | Portal node |
| `rds-postgres` | `10.50.10.13` | Postgres node |
| `vpc-router` | `ether1` `172.28.0.1/24`; `ether2` `10.99.0.1/24`; `ether3` `10.20.0.1/16`; `ether4` `10.30.0.1/24` | `mikrotik/vpc-b2.rsc`; routes VPN client และ `10.50.0.0/16` ผ่าน `172.28.0.2` |
| `target-admin` | `10.99.0.10` | Admin zone |
| `target-staff` | `10.20.0.10` | Staff zone |
| `target-client` | `10.30.0.10` | Client zone |

## GNS3 template และ Auto-discovery

| Template | ค่าหลัก | การค้นหา/override |
|---|---|---|
| MikroTik CHR | RouterOS 7 qcow2, 256 MB RAM, 1 vCPU, telnet, linked clone, 4 `virtio-net-pci` adapters; QEMU options `-nographic -global virtio-net-pci.csum=off -global virtio-net-pci.gso=off -global virtio-net-pci.guest_csum=off` | ชื่อมี `mikrotik` หรือ `chr`; `--mikrotik-template` |
| Windows 11 `tiny11-lite` | 4096 MB, 4 vCPU (min 2), VNC, 2 adapters, linked clone; q35/Hyper-V options ตามบท tutorial | ชื่อ template หรือ disk image มี `tiny11`; `--win11-template` |
| Windows 10 Edu/Pro | 4096 MB, 2 vCPU, VNC, 2 adapters, linked clone; q35 + UEFI + TPM | ชื่อมี `win10` หรือ `windows 10`; `--win10-template` |
| Ubuntu 24.04 seed VM | `ubuntu-24.04-cloudimg-amd64.qcow2`; `build-control-seed.sh` เตรียม disk 25G และ cloud-init seed แยก B1/B2 | `~/GNS3/images/QEMU/` |
| Docker guest templates | Images `mango-gns3-* :local` ถูกใช้กับ GNS3 Docker nodes โดย provisioner | Docker images ต้อง build ไว้บน host ก่อน provision |
| Built-in GNS3 | `Cloud`, `Ethernet switch`, `NAT` | ตรวจมี templates ใน GNS3 controller |

รายละเอียด GUI settings, การสร้าง Windows golden image และ prerequisite อยู่ใน [บท tutorial 02, B0](../tutorial/02-track-b-gns3-mock-cloud.md#part-b0-เตรียม-linux-host-และ-gns3-ทำครั้งเดียว)

## Provisioning, sync และ helper CLI

รันจาก repository root:

| Script | หน้าที่/การใช้งาน |
|---|---|
| `build-images.sh` | เรียก `build-lab-assets.sh` แล้ว build 8 Docker images `:local`; หากหมุน CA ด้วย `--force-ca` ต้อง rebuild images เพื่อให้ B2 `mango-gns3-alb-caddy` มี cert/CA ใหม่ |
| `build-lab-assets.sh` | สร้าง Lab CA/server cert, Windows installer/setup bundle, checksums และ `agent-release.env`; Go `>=1.26` บน Linux GNS3 host |
| `build-control-seed.sh` | สร้าง `mango-ubuntu-24.04-25g.qcow2`, `cloud-ec2-b1-seed.iso`, `ec2-wg-gateway-b2-seed.iso` และ SSH keypair |
| `host-pseudo-isp.sh` | `sudo ./deploy/gns3/host-pseudo-isp.sh <up|down|status>` ควบคุม bridge address, `mango-inet0`, forwarding และ nftables NAT |
| `provision-gns3-lab.py` | สร้าง/ตั้งค่า project, nodes, links, secrets และ CHR routers |
| `sync-lab.sh` | `./deploy/gns3/sync-lab.sh b1` deploy compose และ seed B1; `./deploy/gns3/sync-lab.sh b2 [OOB-IP]` โหลดและเริ่ม gateway บน B2 |
| `vpc-internet.sh` | `./deploy/gns3/vpc-internet.sh <b1|b2> <on|off|status>` สลับ egress ของ VPC |

Provisioner flags สำคัญ:

| Flag | ผล |
|---|---|
| `--lab b1` / `--lab b2` | เลือก lab; `c1`/`c2` ใช้เป็น aliases ได้ |
| `--recreate` | ลบแล้วสร้าง GNS3 project ใหม่ตามชื่อ |
| `--start-core` | เริ่ม router และ cloud nodes |
| `--start-clients` | เริ่ม Windows VMs ทั้งสามเครื่อง |
| `--win11-template`, `--win10-template`, `--mikrotik-template` | ระบุ template ที่ต้องการเอง |
| `--admin-password` | กำหนด seeded ADMIN password (อย่างน้อย 12 ตัวอักษร); รองรับ `SEED_ADMIN_PASSWORD` |
| `--mikrotik-password` | กำหนด CHR admin password; รองรับ `MIKROTIK_ADMIN_PASSWORD` |
| `--configure-routers` | นำ `.rsc` ไปตั้งค่า routers ใน project ที่มีอยู่ |
| `--vpc-internet` | เปิด/ปิด/ตรวจ egress ของ Lab 2 `aws-igw` (`on`, `off`, `status`) |
| `--dry-run` | แสดงแผนโดยไม่เปลี่ยน GNS3 |

Secrets ที่สร้างเก็บใน `deploy/gns3/.local/lab-secrets.json`; อย่าเผยแพร่ค่าเหล่านั้น `sync-lab.sh b1` ใช้ `b1.env`, certs และ `lab-setup/`, รัน Compose และ seed; B2 ใช้ `b2-gateway.env`, ส่ง gateway image เข้า `ec2-wg-gateway` ผ่าน SSH และรอ health endpoint โดยไม่ seed ซ้ำ เพราะ `ecs-api` ทำตอนบูต

## Routing, Egress, Split-tunnel DNS และ Lateral Isolation

- ทั้งสอง ISP routers ให้ clients ออกสู่ pseudo-ISP ผ่าน `203.0.113.1`; WAN ของ ISP-A/B คือ `.21`/`.22`; private RFC1918 destinations ถูก drop ก่อนมี VPN tunnel
- B1 public portal/API อยู่ที่ `203.0.113.10:443` ผ่าน `mango-b1-caddy`; WireGuard UDP endpoint `203.0.113.10:51820` เข้าถึง `cloud-ec2-server`
- B2 `aws-igw` ทำ dst-nat จาก `203.0.113.10:443` ไป `aws-alb` `10.50.1.10` และจาก WG EIP `203.0.113.20:51820` ไป `ec2-wg-gateway` `10.50.1.20`; subnet `10.50.1.0/24` เป็น public และ `10.50.10.0/24` เป็น private
- `vpc-router` route กลับไป VPN clients (`10.13.13.0/24`) ผ่าน `172.28.0.2`; B2 route `10.50.0.0/16` กลับผ่าน `172.28.0.2` ด้วย
- `vpc-internet.sh` เปิด egress เริ่มต้น: B1 เรียก `mango-vpc-internet.sh` บน `cloud-ec2-server`; B2 toggle filter `vpc-internet-egress` บน `aws-igw`
- `WG_DNS=""` โดยตั้งใจ ใช้ split-tunnel DNS: Agent ไม่ push DNS server ให้ Windows; resolver เดิมของ client ยังคงอยู่ และ route เฉพาะ private zones ผ่าน WireGuard
- **Blocked traffic เงียบ:** forward chain `inet mango_vpn` ของ gateway มี policy `drop` และทุก peer มี per-peer `drop` แบบชัดเจนหลังกฎตาม role (`Sobree/vpn-daemon/main.go`) การเชื่อมต่อที่ถูกปฏิเสธจึงหมดเวลา (`ERR_CONNECTION_TIMED_OUT` ใน Edge) และ gateway ไม่ส่งหน้าปฏิเสธการเข้าถึง overlay 403 ในหน้า zone เป็นฝั่งเบราว์เซอร์เท่านั้น จะแสดงเมื่อการตรวจของตัวสลับโซนล้มเหลว และไม่ได้มาแทนการทิ้งแพ็กเก็ตของ nftables
- Lateral isolation: B2 `aws-igw` drop traffic จาก private targets (`172.28.0.0/24`, `10.99.0.0/24`, `10.20.0.0/16`, `10.30.0.0/24`) ไป VPC (`10.50.0.0/16`); B1 `cloud-ec2-server` drop forwarding ไป `203.0.113.0/24` และ `172.29.0.0/24`

## ไฟล์ใน repository และ generated artifacts

| Path | หน้าที่ |
|---|---|
| `deploy/gns3/docker-compose.gns3.yml` | B1 Compose stack บน `cloud-ec2-server` |
| `deploy/gns3/Caddyfile.gns3` | B1 TLS, API/health routing, Portal, `/downloads/` และ `/lab-setup/` |
| `deploy/gns3/setup-target-node.sh` | ตั้ง zone target (`admin`, `staff`, `client`) และ `/health.json` |
| `deploy/gns3/mikrotik/*.rsc` | RouterOS configs: `isp-a.rsc`, `isp-b.rsc`, `vpc-b1.rsc`, `vpc-b2.rsc`, `aws-igw.rsc` |
| `deploy/gns3/images/*` | Docker build context สำหรับ target, ALB Caddy, ECS API/portal และ RDS Postgres |
| `deploy/gns3/.local/lab-ca.crt` / `lab-ca.key` | Lab Root CA; key เป็นความลับ |
| `deploy/gns3/.local/lab-server.crt` / `.key` | TLS certificate และ private key |
| `deploy/gns3/.local/lab-setup/` | Installer, `setup-windows.ps1`, checksums และ bootstrap files |
| `deploy/gns3/.local/lab_ed25519` / `.pub` | SSH keypair สำหรับ sync/management; private key เป็นความลับ |
| `deploy/gns3/.local/lab-secrets.json` | Seed admin และ MikroTik credentials; ห้ามเผยแพร่ |
| `deploy/gns3/.local/agent-release.env` | Agent release metadata สำหรับ installer |
| `deploy/gns3/.local/b1.env` | B1 `.env`: `WG_SERVER_ENDPOINT=203.0.113.10:51820` และ `WG_DNS=""` |
| `deploy/gns3/.local/b2-gateway.env` | B2 gateway environment: `DAEMON_LISTEN_ADDR=0.0.0.0:50051`, `DAEMON_SHARED_SECRET`, `WG_PRIVATE_KEY`, `WG_INTERFACE=wg0`, `WG_LISTEN_PORT=51820`, `WG_GATEWAY_CIDR=10.13.13.1/24`; `WG_SERVER_ENDPOINT=203.0.113.20:51820` และ `VPN_DAEMON_URL=http://10.50.1.20:50051` อยู่ใน GNS3 node environment ของ `ecs-api` แทน |
| `~/GNS3/images/QEMU/` | QEMU base images, cloud disk และ seed ISOs |

## การตรวจสอบ

สำหรับขั้นตอนทีละขั้น ดูบท [Track B: ห้องแล็บ GNS3 จำลองคลาวด์ (B1 และ B2)](../tutorial/02-track-b-gns3-mock-cloud.md) ทั้ง Part B1 และ Part B2 ตรวจตามลำดับดังนี้:

1. Pseudo-ISP ตอบที่ `203.0.113.10`, `.21` และ `.22` (`sudo ./deploy/gns3/host-pseudo-isp.sh status`)
2. Zone targets เข้าไม่ได้ก่อนมี tunnel
3. แต่ละ desktop มี WireGuard peer ที่ handshake ล่าสุด (`wg show` บน gateway) และ UDP traffic มาจากที่อยู่ ISP
4. RBAC matrix ตรงกับ policy ที่ seed ไว้ และ `nft list table inet mango_vpn` บน gateway แสดงกฎชุดเดียวกัน ตรวจด้วยสายตาก่อน: เปิดสาม URL `*.internal.mango.lab` ใน Microsoft Edge (ดู [Zone web apps](#zone-web-apps)) โซนที่ได้สิทธิ์จะแสดงผล โซนที่ถูกปฏิเสธจะหมดเวลาเมื่อพิมพ์ URL และแสดง overlay 403 เมื่อคลิกจากตัวสลับโซน การตรวจ `/health.json` ผ่าน PowerShell เป็นการตรวจอัตโนมัติแบบเลือกทำ

---

[กลับไปบท tutorial 02: Track B (B1 และ B2)](../tutorial/02-track-b-gns3-mock-cloud.md)
