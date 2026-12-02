> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/02-track-b-gns3-mock-cloud.md) | **🇹🇭 ภาษาไทย**
>
> 🏠 [สารบัญคู่มือ](README.md) › [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) › [01 Track A](01-track-a-local-dev.md) · **02 Track B (B1 และ B2)** · [03 Track C](03-track-c-cloud-deployment.md) · [04 การทดสอบ](04-testing-playbook.md) · [05 การแก้ไขปัญหา](05-troubleshooting-and-reference.md) · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)

---

# 🌩️ Track B: ห้องแล็บ GNS3 จำลองคลาวด์ (B1 และ B2)

Track B พิสูจน์เส้นทาง Zero-Trust แบบครบวงจรด้วย WireGuard และ `nftables` ใน **โปรเจกต์ GNS3 สองโปรเจกต์ที่แยกจากกัน**: B1 จำลอง Single-EC2 ที่รัน Docker Compose และ B2 จำลอง AWS Split-VPC แต่ละโปรเจกต์มีเราเตอร์, Windows Client VM สามเครื่อง (`admin-win11`, `staff-win10`, `client-win11`) และ target ส่วนตัวของตนเองที่ `10.99.0.10`, `10.20.0.10`, `10.30.0.10` ตามลำดับ

ใช้บทนี้ทำ B0 เพียงครั้งเดียวบน Linux GNS3 host จากนั้นทำ B1 หรือ B2 ได้อย่างอิสระ (หรือข้ามไป B2 หลัง B0) ขั้นตอนติดตั้ง Windows Agent และ TOTP ของแต่ละ lab ต้องทำแยกกัน ดูค่าทางเทคนิคเพิ่มเติมที่ [เอกสารอ้างอิง GNS3](../deploy/gns3.md)

## ภาพรวม: B1 กับ B2 ในพริบตา

| มิติ | Part B1 (`--lab b1`) | Part B2 (`--lab b2`) |
|---|---|---|
| ชื่อโปรเจกต์ GNS3 | `Mango-VPN-TrackB1-SingleEC2` | `Mango-VPN-TrackB2-AWS-VPC` |
| ขนาดโทโพโลยี | 15 nodes, 14 links | 22 nodes, 21 links |
| รูปแบบ Cloud | `cloud-ec2-server` Linux VM เครื่องเดียวรัน Docker Compose | `aws-igw` + `aws-alb` + `ec2-wg-gateway` + `ecs-api` + `ecs-portal` + `rds-postgres` |
| Public IP ของ Portal / API | `203.0.113.10:443` ผ่าน `mango-b1-caddy` | `203.0.113.10:443` ผ่าน NAT บน `aws-igw` ไป `aws-alb` `10.50.1.10` |
| WireGuard UDP endpoint | `203.0.113.10:51820` บน `cloud-ec2-server` | `203.0.113.20:51820` (EIP) บน `aws-igw` NAT ไป `ec2-wg-gateway` `10.50.1.20` |
| ฐานข้อมูล | คอนเทนเนอร์ `mango-b1-postgres` | Docker node `rds-postgres` |
| การ Seed | `sync-lab.sh b1` รัน `seed.js` และ `seed-test-targets.js` | `ecs-api` seed อัตโนมัติตอนบูตด้วย `SEED_ON_BOOT=true` |
| SSH เข้า Gateway | `lab@203.0.113.10` | `lab@<ec2-wg-gateway virbr0 IP>` |

> **ขอบเขตแยกกับส่วนที่ใช้ร่วมกัน:** เราเตอร์ MikroTik, switches, Windows VMs, zone targets และฐานข้อมูลเป็นคนละชุดในแต่ละโปรเจกต์ การติดตั้ง Agent, CA trust, บัญชี `staff01`/`client01` และ TOTP ที่ทำใน B1 **ไม่**ติดไป B2 (และกลับกัน) ส่วน Linux host ใช้ `virbr-gns3` (`203.0.113.1/24`), TAP `mango-inet0`, pseudo-ISP NAT และ IP plan `203.0.113.0/24` ร่วมกัน จึงเปิดได้ครั้งละ **หนึ่งโปรเจกต์** เท่านั้น

## 3. เว็บแอปภายในทั้งสามโซนที่ใช้ตรวจสอบ

แต่ละ zone target เป็น Nginx container ที่เสิร์ฟเว็บแอปภายในและ endpoint `/health.json` ให้ตรวจสอบแล็บด้วยสายตาใน **Microsoft Edge ผ่าน HTTP** โดยใช้ชื่อ DNS ภายใน `/health.json` ใช้กับการตรวจสอบด้วย CLI แบบเลือกทำ และใช้กับการ์ด diagnostics แบบสดของหน้าเว็บ

| โซน | ชื่อหน้า (title) | URL ภายใน | Address | สีหลัก | ป้าย | บทบาทที่เข้าได้ |
|---|---|---|---|---|---|---|
| `admin` | Admin Infrastructure Console | `http://admin.internal.mango.lab/` | `10.99.0.10` | โทนชมพู Rose (`#fb7185`) บนพื้นหลังมืด | `ADMIN ONLY` | ADMIN เท่านั้น |
| `staff` | Staff Internal Workspace | `http://staff.internal.mango.lab/` | `10.20.0.10` | โทนเหลืองอำพัน Amber (`#f59e0b`) พร้อมไฮไลต์ Sky (`#38bdf8`) | `ADMIN + STAFF` | ADMIN และ STAFF |
| `client` | Client Shared Portal | `http://client.internal.mango.lab/` | `10.30.0.10` | โทนเขียวมรกต Emerald (`#34d399`) พร้อมไฮไลต์ Teal (`#2dd4bf`) | `ALL VPN ROLES` | ADMIN, STAFF และ CLIENT |

URL แบบ IP โดยตรง เช่น `http://10.99.0.10/` ให้ผลเหมือนกัน ทุกหน้ามีองค์ประกอบดังนี้:

- แบนเนอร์ **Connected via Mango VPN** ในส่วน hero ข้อความคงที่คือ "WireGuard tunnel is active" แบนเนอร์นี้ไม่ได้แสดง IP
- **ตัวสลับโซนข้ามโซน** บนแถบด้านบน มีปุ่ม Admin, Staff, Client พร้อม IP ของแต่ละโซน โซนปัจจุบันจะถูกไฮไลต์
- การ์ด **Live VPN diagnostics** มีช่อง **Tunnel IP** แสดง client VPN IP ตามที่ target เห็น ซึ่งก็คือ WireGuard tunnel address ของคุณ (`10.13.13.x`) Nginx ใส่ค่านี้ลงใน HTML ตั้งแต่แรก และสคริปต์รีเฟรชจาก `/health.json` (`clientVpnIp`) ตอนโหลดหน้า และเมื่อคลิก **Refresh Status** การ์ดนี้ยังแสดง Scheme, Port และ Timestamp

เบราว์เซอร์แสดงผลได้สามสถานะ:

| สถานะ | Edge แสดงอะไร | เหตุผล |
|---|---|---|
| ก่อนเชื่อม VPN | ทุก URL ของโซนหมดเวลา (`ERR_CONNECTION_TIMED_OUT`) | โซน private เข้าไม่ถึงโดยไม่มี tunnel |
| หลังเชื่อม VPN และเป็นโซนที่อนุญาต | แอปแสดงผลตามปกติ การ์ด **Live VPN diagnostics** แสดง `Client VPN IP: 10.13.13.x` | Tunnel ทำงานและ nftables อนุญาตบทบาทนั้น |
| หลังเชื่อม VPN และเป็นโซนที่ถูกปฏิเสธ พิมพ์ URL ใน address bar | หน้าหมดเวลา (`ERR_CONNECTION_TIMED_OUT`) | นโยบาย nftables ของ gateway ทิ้งแพ็กเก็ตแบบเงียบ (stealth drop) จึงไม่มีหน้าปฏิเสธการเข้าถึง |
| หลังเชื่อม VPN และเป็นโซนที่ถูกปฏิเสธ คลิกจากตัวสลับโซน | หน้า overlay **403 — Not Authorized** | ตัวสลับตรวจ `/health.json` ของ target ก่อน (รอสูงสุด 2.2 วินาที) เมื่อการตรวจถูกบล็อก หน้าจะแสดง overlay แทนการเปลี่ยนหน้า |

> **overlay 403:** overlay เป็น modal สีเข้มที่มีป้าย `MANGO VPN / ZERO-TRUST POLICY` และหัวข้อ **403 — Not Authorized** ข้อความระบุโซนที่คลิก: คลิก **Admin** จะแจ้งว่าโซนนี้จำกัดให้ **ADMIN only** และคลิก **Staff** จะแจ้งว่าจำกัดให้ **ADMIN and STAFF only** ทั้งสองแบบมีประโยค "Access was blocked by Mango VPN's zero-trust WireGuard firewall" ปุ่มคือ **Return to <โซนปัจจุบัน>** และ **Open URL directly anyway** ปุ่มหลังเปิด URL ในแท็บเดิม ซึ่งจะหมดเวลาเหมือนกรณีพิมพ์ URL overlay เป็นเพียงคำอธิบายฝั่งเบราว์เซอร์ การบังคับใช้จริงคือ nftables ที่ทิ้งแพ็กเก็ต

---

## Part B0: เตรียม Linux host และ GNS3 (ทำครั้งเดียว)

ทำขั้นตอน B0 บน Linux GNS3 host ก่อนเริ่ม B1 หรือ B2 คำสั่ง build และ provision ด้านล่างให้รันจากราก repository

### B0.1 ติดตั้งเครื่องมือที่จำเป็นบน Linux host

ต้องมี GNS3 Server และ GUI `v3.1+`, Docker Engine ที่ทำงานและผู้ใช้ปัจจุบันอยู่ในกลุ่ม `docker`, QEMU/KVM, libvirt, Go `>=1.26`, WireGuard tools และเครื่องมือประกอบ assets ดังนี้ `xorriso`, `qemu-img`, `openssh-client`, `openssl`, `rsync`, `nftables`, `tcpdump`, `python3`, `jq` และ `curl` (แพ็กเกจ `nsis`/`makensis` เป็นตัวเลือก หากไม่มี `package-agent.sh` จะใช้ Docker `debian:bookworm-slim`)

Debian/Ubuntu:

```bash
sudo apt update
sudo apt install -y qemu-system-x86 qemu-utils libvirt-daemon-system libvirt-clients \
  xorriso wireguard-tools openssh-client openssl rsync nftables tcpdump python3 jq curl
```

ติดตั้ง Docker Engine และ Go `>=1.26` จากแหล่งทางการ (เนื่องจากแพ็กเกจใน Ubuntu repository อาจเก่าเกินไป) หากเพิ่มผู้ใช้เข้ากลุ่ม `docker` (`sudo usermod -aG docker "$USER"`) ให้ออกจากระบบแล้วล็อกอินใหม่ จากนั้นตรวจสอบ:

```bash
docker info
go version
ls -l /dev/kvm
which xorriso qemu-img wg ssh-keygen openssl rsync nft tcpdump jq curl
```

`go version` ต้องเป็น Go 1.26 ขึ้นไป เนื่องจาก `build-lab-assets.sh` เรียก `scripts/package-agent.sh` เพื่อ cross-compile Windows installer binaries บน **Linux GNS3 host**; Windows client VM ใช้ installer `.exe` และไม่ต้องติดตั้ง Go ตรวจว่ามี GNS3 built-in templates `Cloud`, `Ethernet switch` และ `NAT` พร้อมยืนยัน GNS3 v3 controller authentication จาก `~/.config/GNS3/3.1/gns3_gui.conf` หรือกำหนด `GNS3_URL`, `GNS3_USERNAME`, `GNS3_PASSWORD` ใน environment

### B0.2 สร้าง persistent host bridge `virbr-gns3`

`host-pseudo-isp.sh up` ต้องมี Linux bridge `virbr-gns3` อยู่ก่อน สร้าง libvirt network แบบ isolated L2:

```bash
cat > /tmp/gns3-lab.xml <<'XML'
<network>
  <name>gns3-lab</name>
  <bridge name='virbr-gns3' stp='on' delay='0'/>
</network>
XML
sudo virsh net-define /tmp/gns3-lab.xml
sudo virsh net-autostart gns3-lab
sudo virsh net-start gns3-lab
ip -br link show virbr-gns3
```

นอกจาก `virbr-gns3` แล้ว ให้ตรวจว่า libvirt default NAT network และ bridge `virbr0` ทำงานอยู่ด้วย เพราะ `oob-nat` และ OOB SSH ของ `ec2-wg-gateway` ใช้เครือข่ายนี้

### B0.3 ดาวน์โหลด Ubuntu 24.04 cloud image

```bash
mkdir -p ~/GNS3/images/QEMU
curl -fsSL -o ~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2 https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
qemu-img info ~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2
```

### B0.4 ดาวน์โหลดและนำเข้า MikroTik CHR template

ดาวน์โหลด RouterOS 7 Cloud Hosted Router (CHR) raw disk image zip (`chr-7.x.img.zip`) จาก `https://mikrotik.com/download`, แตกไฟล์ แล้วแปลงเป็น qcow2:

```bash
qemu-img convert -f raw -O qcow2 chr-7.*.img ~/GNS3/images/QEMU/mikrotik-chr-7.x.qcow2
```

ใน GNS3 GUI เปิด **Edit → Preferences → QEMU VMs → New** แล้วกำหนด:

- Name: `MikroTik CHR` (auto-discovery มองหาชื่อ `mikrotik` หรือ `chr`; ใช้ `--mikrotik-template` เพื่อระบุชื่ออื่น)
- Category `Routers`, RAM `256 MB`, vCPU `1`, Console `telnet`
- Disk `mikrotik-chr-7.x.qcow2`, เปิด linked clone
- Network adapters `4`, type `virtio-net-pci`
- Additional QEMU options: `-nographic -global virtio-net-pci.csum=off -global virtio-net-pci.gso=off -global virtio-net-pci.guest_csum=off` (provisioner บังคับตัวเลือกเหล่านี้ให้แต่ละ node ด้วย)

CHR Free จำกัดความเร็วที่ 1 Mbps ต่อ interface; ดาวน์โหลด installer Windows ขนาดประมาณ 10 MB อาจใช้เวลาราวหนึ่งนาที ซึ่งเพียงพอสำหรับ PoC

### B0.5 นำเข้า Windows 11 และ Windows 10 templates

ใน **Edit → Preferences → QEMU VMs → New** สร้าง templates และเปิด linked clone ทั้งคู่ Provisioner จับคู่ `admin-win11` และ `client-win11` จากชื่อ QEMU template หรือ `hda_disk_image` ที่มี `tiny11`; ใช้ `--win11-template "<exact name>"` เมื่อต้องการระบุเอง ส่วน `staff-win10` ค้นชื่อที่มี `win10` หรือ `windows 10`; ใช้ `--win10-template "<exact name>"` หากจำเป็น

- **Windows 11**: Name `tiny11-lite (Windows 11)`, Category `Guests`, RAM `4096 MB`, vCPU `4` (อย่างน้อย 2), Console `vnc`, disk `golden-tiny11-lite.qcow2` (VirtIO หรือ SATA ตามที่สร้าง), adapters `2` ชนิด `virtio-net-pci` (adapter 0 ต่อ `isp-a-sw`), options `-machine q35 -cpu host,hv_relaxed,hv_vapic,hv_spinlocks=0x1fff,hv_vpindex,hv_runtime,hv_synic,hv_stimer,hv_time -vga virtio`
- **Windows 10**: Name `Windows 10 Edu/Pro (Ready VM)`, Category `Guests`, RAM `4096 MB`, vCPU `2`, Console `vnc`, disk `golden-win10-edu.qcow2` (q35 + UEFI + TPM, มี VirtIO guest tools), adapters `2` ชนิด `virtio-net-pci` (adapter 0 ต่อ `isp-b-sw`), options `-machine q35 -vga virtio`

<details>
<summary>วิธีสร้าง golden Windows <code>.qcow2</code> ใหม่จาก ISO และ <code>virtio-win.iso</code></summary>

1. สร้างดิสก์ Windows 11 ขนาด 40 GB (หรือเปลี่ยนชื่อไฟล์เป็น `golden-win10-edu.qcow2`): `qemu-img create -f qcow2 ~/GNS3/images/QEMU/golden-tiny11-lite.qcow2 40G`
2. ดาวน์โหลด Fedora `virtio-win.iso` จาก `https://fedorapeople.org/groups/virt/virtio-win/direct-downloads/stable-virtio/virtio-win.iso` ไปไว้ใน `~/GNS3/images/QEMU/`
3. แนบ Windows ISO เป็น `cdrom` และแนบ `virtio-win.iso` เป็น CD ตัวที่สอง (หรือใช้ temporary QEMU VM ใน GNS3 กับ `OVMF_CODE_4M.fd` หากต้องใช้ UEFI) แล้วบูตผ่าน VNC
4. ที่หน้ากำหนดดิสก์ Windows ให้โหลด storage driver `viostor` และ network driver `NetKVM` จาก `virtio-win.iso`; ติดตั้ง/OOBE ให้เสร็จ ติดตั้ง `virtio-win-guest-tools.exe` และตรวจ DHCP กับ Edge จากนั้นปิด Windows อย่างถูกต้องด้วย `shutdown /s /t 0` เพื่อให้ linked clones บูตได้สะอาด
5. ถอด ISO ออกจาก GNS3 template เพื่อให้ clone บูตจาก golden `.qcow2` โดยตรง หากใช้ชื่อ template อื่น ให้ระบุ `--win11-template` หรือ `--win10-template`

</details>

### B0.6 Build Docker images, lab assets และ cloud-init seeds

`build-images.sh` เรียก `build-lab-assets.sh` ก่อนเสมอ: หากยังไม่มีจะสร้าง `deploy/gns3/.local/lab-ca.crt` และ `.key`, ออก `lab-server.crt` ที่ SAN `DNS:vpn.mango.lab,IP:203.0.113.10`, cross-compile/package `mango-agent-setup-<version>.exe`, `SHA256SUMS.txt`, `setup-windows.ps1` และ `agent-release.env`; จากนั้น build Docker images `:local` ทั้ง 8 รายการ

```bash
./deploy/gns3/build-images.sh
```

รัน `build-lab-assets.sh` แยกเดี่ยวเฉพาะเมื่อต้องการ refresh installer/setup bundle โดยไม่ build images ใหม่ หากใช้ `--force-ca` เพื่อหมุน CA ต้องรัน `build-images.sh` ซ้ำเพื่อให้ `mango-gns3-alb-caddy:local` (B2) บรรจุ server certificate และ CA bundle ใหม่ และต้อง trust CA ใหม่บน Windows VM ทุกเครื่อง

Images ที่สร้างได้แก่ `mango-gns3-gateway`, `mango-gns3-api`, `mango-gns3-portal`, `mango-gns3-target`, `mango-gns3-alb-caddy`, `mango-gns3-ecs-api`, `mango-gns3-ecs-portal`, `mango-gns3-rds-postgres` จากนั้นสร้าง disk, seed ISOs และ SSH keypair:

```bash
./deploy/gns3/build-control-seed.sh
```

สคริปต์สร้าง `~/GNS3/images/QEMU/mango-ubuntu-24.04-25g.qcow2` (ขยายเป็น 25G), `cloud-ec2-b1-seed.iso`, `ec2-wg-gateway-b2-seed.iso` และ `deploy/gns3/.local/lab_ed25519` (`.pub`) ตรวจสอบ:

```bash
docker images 'mango-gns3-*'
ls -lh ~/GNS3/images/QEMU/*seed.iso ~/GNS3/images/QEMU/mango-ubuntu-24.04-25g.qcow2 deploy/gns3/.local/lab_ed25519
```

### B0.7 เปิด pseudo-ISP และ preflight ทั้งสอง lab

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh up
sudo ./deploy/gns3/host-pseudo-isp.sh status
```

สถานะควรแสดง `203.0.113.1/24` บน `virbr-gns3`, TAP `mango-inet0`, `ip_forward: 1` และตาราง nftables `mango_pseudo_isp` การ ping ไปยัง lab nodes อาจไม่ผ่านจนกว่าโปรเจกต์จะทำงาน ตรวจแผนของทั้งสองโปรเจกต์โดยไม่เปลี่ยน GNS3:

```bash
python3 deploy/gns3/provision-gns3-lab.py --lab b1 --dry-run
python3 deploy/gns3/provision-gns3-lab.py --lab b2 --dry-run
```

คาดว่าจะเห็น `Dry run OK for Mango-VPN-TrackB1-SingleEC2 (lab=b1):` พร้อม `Nodes (15)`, `Links (14)` และ `Dry run OK for Mango-VPN-TrackB2-AWS-VPC (lab=b2):` พร้อม `Nodes (22)`, `Links (21)`

---

## Part B1: Lab 1 — `Mango-VPN-TrackB1-SingleEC2` (Single EC2)

B1 เป็นโปรเจกต์แยก มี cloud Linux VM เครื่องเดียวชื่อ `cloud-ec2-server` รัน stack ทั้งหมดด้วย Docker Compose

### โทโพโลยี B1

```mermaid
flowchart LR
    host_isp["host-isp: virbr-gns3 203.0.113.1, TAP mango-inet0"] --- internet_sw["internet-sw: 203.0.113.0/24"]
    internet_sw --- isp_a["isp-a-router: ether1 203.0.113.21, ether2 192.168.10.1/24"]
    isp_a --- isp_a_sw["isp-a-sw"]
    isp_a_sw --- admin["admin-win11"]
    isp_a_sw --- client["client-win11"]
    internet_sw --- isp_b["isp-b-router: ether1 203.0.113.22, ether2 192.168.20.1/24"]
    isp_b --- isp_b_sw["isp-b-sw"]
    isp_b_sw --- staff["staff-win10"]
    internet_sw --- server["cloud-ec2-server: eth0 203.0.113.10, eth1 172.28.0.2/24, eth2 DHCP via oob-nat"]
    oob_nat["oob-nat"] --- server
    server --- compose["Docker Compose network 172.29.0.0/24: mango-b1-caddy, mango-b1-portal, mango-b1-api, mango-b1-postgres, mango-b1-vpn-gateway (172.29.0.10)"]
    server --- vpc_router["vpc-router: ether1 172.28.0.1/24, ether2 10.99.0.1/24, ether3 10.20.0.1/16, ether4 10.30.0.1/24"]
    vpc_router --- target_admin["target-admin: 10.99.0.10"]
    vpc_router --- target_staff["target-staff: 10.20.0.10"]
    vpc_router --- target_client["target-client: 10.30.0.10"]
```

### B1.1 Provision และเริ่มโปรเจกต์

```bash
python3 deploy/gns3/provision-gns3-lab.py --lab b1 --recreate --start-core --start-clients
```

คำสั่งสร้างใหม่ `Mango-VPN-TrackB1-SingleEC2` (15 nodes, 14 links), สร้าง secrets ใน `deploy/gns3/.local/lab-secrets.json` และ `deploy/gns3/.local/b1.env` (`WG_SERVER_ENDPOINT=203.0.113.10:51820`, `WG_DNS=""`), บูตและตั้งค่า `isp-a-router`, `isp-b-router`, `vpc-router` ผ่าน telnet console โดยตั้งรหัส `admin` เป็น `mikrotik_admin_password` และเริ่ม core nodes กับ Windows VMs ทั้งสามเครื่อง

อ่านข้อมูลล็อกอินอย่างปลอดภัยโดยไม่ต้องคัดลอกค่าลงเอกสาร:

```bash
jq -r '{admin_user: .seed_admin_username, admin_pass: .seed_admin_password, mikrotik_pass: .mikrotik_admin_password}' deploy/gns3/.local/lab-secrets.json
```

กำหนดรหัสเองได้ด้วย `--admin-password`/`SEED_ADMIN_PASSWORD` (อย่างน้อย 12 ตัวอักษร) และ `--mikrotik-password`/`MIKROTIK_ADMIN_PASSWORD`

### B1.2 รอ cloud-init และ Sync stack

รอ `cloud-ec2-server` ตอบ ping/SSH ที่ `203.0.113.10`; cloud-init ติดตั้ง Docker, WireGuard และแพ็กเกจในครั้งแรก อาจใช้เวลา 1–3 นาที:

```bash
until ssh -i deploy/gns3/.local/lab_ed25519 -o StrictHostKeyChecking=accept-new -o ConnectTimeout=3 lab@203.0.113.10 true 2>/dev/null; do sleep 5; done
./deploy/gns3/sync-lab.sh b1
```

`sync-lab.sh b1` rsync repository, เขียน `.env` จาก `b1.env`, คัดลอก TLS certs และ `lab-setup/`, รัน `docker compose -f deploy/gns3/docker-compose.gns3.yml --env-file .env up -d --build`, รอ `mango-b1-api` healthy แล้วรัน `seed.js` (สร้าง roles, `admin`, ลงทะเบียน agent release `windows-x64`) และ `seed-test-targets.js` (12 Track B RBAC policies)

### B1.3 ตรวจ stack, routers และ egress

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh status
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker ps --format "table {{.Names}}\t{{.Status}}"'
curl --fail --cacert deploy/gns3/.local/lab-ca.crt --resolve vpn.mango.lab:443:203.0.113.10 https://vpn.mango.lab/health
./deploy/gns3/vpc-internet.sh b1 status
```

Host status ควรแสดง ping `203.0.113.10`, `203.0.113.21`, `203.0.113.22` เป็น `ok`; `docker ps` แสดงทั้งห้า containers: `mango-b1-postgres`, `mango-b1-vpn-gateway`, `mango-b1-api`, `mango-b1-portal`, `mango-b1-caddy`; egress เริ่มต้นเป็น `on`

### B1.4 ตรวจการแยกโซนก่อนต่อ VPN

เปิด VNC console ของ `client-win11` ใน GNS3 แล้วรัน PowerShell ก่อนเชื่อม Agent:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

ทั้งสามรายการควรได้ `TcpTestSucceeded : False` เพราะ ISP routers ปิดกั้น private RFC1918 destinations ไปทาง WAN ก่อนมี tunnel

จากนั้นเปิด URL ทั้งสามใน Microsoft Edge: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/` และ `http://client.internal.mango.lab/` ก่อนมี tunnel แต่ละ URL ควรหมดเวลาพร้อม `ERR_CONNECTION_TIMED_OUT`

### B1.5 Onboard `admin-win11`, enroll TOTP และสร้างผู้ใช้

ที่ VNC console ของ `admin-win11` เปิด PowerShell **as Administrator** เพื่อติดตั้ง Lab Root CA ไปยัง `LocalMachine\Root`:

```powershell
irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 -OutFile setup-windows.ps1
Set-ExecutionPolicy -Scope Process Bypass
.\setup-windows.ps1
```

เปิด Edge ไป `https://vpn.mango.lab`, ลงชื่อเข้า `admin` ด้วย `seed_admin_password` จาก `lab-secrets.json` และทำ TOTP enrollment ให้เสร็จ (QR/Base32 key และรหัส 6 หลัก) ดาวน์โหลด `mango-agent-setup-<version>.exe` จาก Help tab หรือ `https://vpn.mango.lab/downloads/` / `http://vpn.mango.lab/lab-setup/` การดาวน์โหลดอาจใช้เวลาราวหนึ่งนาทีจากข้อจำกัด CHR Free 1 Mbps; หากไม่มี `wireguard-amd64-0.5.3.msi` installer จะดาวน์โหลดเมื่อติดตั้งครั้งแรก จึงต้องมี outbound internet

รัน installer GUI, ยอมรับ `C:\Program Files\MangoVPN`, ใส่ `https://vpn.mango.lab` ในหน้า **API URL** แล้วติดตั้งให้เสร็จ (ทางเลือก: `.\setup-windows.ps1 -InstallAgent` ติดตั้งแบบเงียบ `/S` โดยข้ามหน้า API URL และใช้ one-click `/pair` origin approval) ตรวจ tray เป็น `MANGO VPN v<version> - Disconnected` แล้วใน Portal → **VPN Connect** เลือก **Pair Agent (One Click)** → **Approve** → **Connect VPN** ควรเห็น `Connected: 10.13.13.2 (WireGuard)` และ tunnel `mango0`

ใน B1 database ให้สร้างผู้ใช้เพิ่มในแท็บ **Users** (seed สร้างเฉพาะ `admin`): `staff01` / `staff01@mangovpn.local` / `STAFF` และ `client01` / `client01@mangovpn.local` / `CLIENT` โดยกำหนดรหัสผ่านที่แข็งแรงอย่างน้อย 12 ตัวอักษร เก็บไว้เป็นความลับ

### B1.6 Onboard `staff-win10` และ `client-win11`

แต่ละ VM เป็น linked clone ที่มี OS disk แยกจากเครื่องอื่น ทำ onboarding ทั้งหมดกับทั้งสองเครื่อง:

- **`staff-win10`** (ISP-B, `192.168.20.x`): PowerShell as Administrator รันคำสั่งติดตั้ง CA ด้านบน → Edge เปิด `https://vpn.mango.lab` → ลงชื่อเป็น `staff01` และ enroll TOTP → ติดตั้ง `mango-agent-setup-<version>.exe` โดยตั้ง API URL เป็น `https://vpn.mango.lab` → **Pair Agent (One Click)** → **Approve** → **Connect VPN**
- **`client-win11`** (ISP-A, `192.168.10.x`): ติดตั้ง CA ด้วย PowerShell as Administrator → Edge เปิด `https://vpn.mango.lab` → ลงชื่อเป็น `client01` และ enroll TOTP → ติดตั้ง installer เดียวกันโดยตั้ง API URL เป็น `https://vpn.mango.lab` → **Pair Agent (One Click)** → **Approve** → **Connect VPN**

จุดตรวจสอบ: tray ของทั้งสามเดสก์ท็อปแสดง `Connected: 10.13.13.x`

### B1.7 ตรวจ WireGuard, multi-ISP, RBAC และ nftables

ตรวจ peers บน `cloud-ec2-server`:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-b1-vpn-gateway wg show'
```

ควรมี 3 peers (`10.13.13.2/32`, `.3/32`, `.4/32`) พร้อม recent handshake: สอง peers จาก ISP-A มี endpoint `203.0.113.21:<port>` (`admin-win11`, `client-win11`) และหนึ่ง peer จาก ISP-B มี `203.0.113.22:<port>` (`staff-win10`) ตรวจ UDP จาก host:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

ควรเห็น UDP ระหว่าง `203.0.113.21`/`203.0.113.22` กับ `203.0.113.10.51820`

ทดสอบ RBAC ในแต่ละ VM โดยตรวจด้วยเบราว์เซอร์ก่อน แล้วตามด้วยการตรวจด้วย CLI แบบเลือกทำ ทั้งสองแบบอ้างอิงกับตารางด้านล่าง

**การตรวจด้วยเบราว์เซอร์ใน Edge (วิธีหลัก):** เปิด URL เหล่านี้ใน Microsoft Edge ผ่าน HTTP บนแต่ละ VM: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/` และ `http://client.internal.mango.lab/` โซนที่ได้สิทธิ์จะแสดงแอปเต็มรูปแบบ และการ์ด **Live VPN diagnostics** จะแสดง `Client VPN IP: 10.13.13.x` โซนที่ถูกปฏิเสธเมื่อพิมพ์ URL ใน address bar จะหมดเวลาพร้อม `ERR_CONNECTION_TIMED_OUT` ส่วนการคลิกจากตัวสลับโซนจะแสดง overlay **403 — Not Authorized** แทน URL แบบ IP โดยตรง (`http://10.99.0.10/`, `http://10.20.0.10/`, `http://10.30.0.10/`) หมดเวลาใน address bar เช่นเดียวกัน

**การตรวจด้วย CLI (ทางเลือก):** ลูป PowerShell นี้เป็นการตรวจอัตโนมัติแทนการดูด้วยเบราว์เซอร์ ไม่ใช่การทดสอบหลัก ให้รันบนแต่ละ VM:

```powershell
foreach ($t in '10.99.0.10','10.20.0.10','10.30.0.10') {
  Test-NetConnection $t -Port 80 | Select-Object RemoteAddress, TcpTestSucceeded
  try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://$t/health.json").StatusCode } catch { "blocked: $($_.Exception.Message)" }
}
```


| Windows VM (role) | `10.99.0.10` admin | `10.20.0.10` staff | `10.30.0.10` client |
|---|---|---|---|
| `admin-win11` (ADMIN) | Allowed | Allowed | Allowed |
| `staff-win10` (STAFF) | Denied | Allowed (HTTP/HTTPS) | Allowed (HTTP/HTTPS) |
| `client-win11` (CLIENT) | Denied | Denied | Allowed (HTTP/HTTPS) |

ตรวจ policy ที่ใช้จริง:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-b1-vpn-gateway nft list table inet mango_vpn'
```

### B1.8 ทดสอบ Admin disconnect และ revoke

บน `admin-win11` ไปที่ **Sessions** แล้วคลิก **Disconnect** ใน active session ของ `client01` จากนั้นตรวจ `wg show` อีกครั้งด้วยคำสั่ง B1.7: peer ของ `client01` ควรถูกลบจาก `wg0` ทันที และ `client-win11` เข้า `http://10.30.0.10/` ไม่ได้ ก่อน reconnect ให้คลิก **Disconnect VPN** ที่ tray หรือ Portal เพื่อ sync สถานะ Agent การกด **Devices → Revoke** จะระงับ `deviceFingerprint` ของ VM นั้นถาวร จนกว่าจะติดตั้งใหม่/reset agent identity ใน `C:\ProgramData\MangoVPN\config.json`

ตรวจ peer ที่ `cloud-ec2-server` หลัง disconnect:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-b1-vpn-gateway wg show'
```

---

## Part B2: Lab 2 — `Mango-VPN-TrackB2-AWS-VPC` (AWS Split-VPC)

> **นี่คือโปรเจกต์แยกจาก B1** มี Windows linked-clone VMs, routers, targets และ `rds-postgres` ชุดใหม่ CA trust, Agent, ผู้ใช้ `staff01`/`client01` และ TOTP enrollments จาก B1 ไม่มีอยู่ใน B2 ต้อง onboard ใหม่ทั้งหมด เปิดได้ครั้งละหนึ่ง lab เพราะใช้ `203.0.113.0/24` ร่วมกัน

### โทโพโลยี B2

```mermaid
flowchart LR
    host_isp["host-isp: virbr-gns3 203.0.113.1"] --- internet_sw["internet-sw: 203.0.113.0/24"]
    internet_sw --- isp_a["isp-a-router: ether1 203.0.113.21, ether2 192.168.10.1/24"]
    isp_a --- isp_a_sw["isp-a-sw"]
    isp_a_sw --- admin["admin-win11"]
    isp_a_sw --- client["client-win11"]
    internet_sw --- isp_b["isp-b-router: ether1 203.0.113.22, ether2 192.168.20.1/24"]
    isp_b --- isp_b_sw["isp-b-sw"]
    isp_b_sw --- staff["staff-win10"]
    internet_sw --- igw["aws-igw: ether1 203.0.113.2; VIP .10 ALB and .20 WG EIP; ether2 10.50.1.1/24; ether3 10.50.10.1/24; ether4 172.28.0.2/24"]
    pub_sw["pub-sw: 10.50.1.0/24"] --- igw
    igw --- private_sw["priv-sw: 10.50.10.0/24"]
    pub_sw --- alb["aws-alb: 10.50.1.10"]
    pub_sw --- gateway["ec2-wg-gateway: eth0 10.50.1.20, eth1 oob-nat; mango-b2-vpn-gateway 172.29.0.10"]
    oob_nat["oob-nat"] --- gateway
    private_sw --- api["ecs-api: 10.50.10.11, SEED_ON_BOOT=true"]
    private_sw --- portal["ecs-portal: 10.50.10.12"]
    private_sw --- rds["rds-postgres: 10.50.10.13"]
    igw --- vpc_router["vpc-router: ether1 172.28.0.1/24, ether2 10.99.0.1/24, ether3 10.20.0.1/16, ether4 10.30.0.1/24"]
    vpc_router --- target_admin["target-admin: 10.99.0.10"]
    vpc_router --- target_staff["target-staff: 10.20.0.10"]
    vpc_router --- target_client["target-client: 10.30.0.10"]
```

### B2.1 ปิด B1 หากทำงานอยู่ และ provision B2

หยุด/ปิด B1 ใน GNS3 GUI ก่อน หากยังเปิดอยู่ (provisioner จะปิดโปรเจกต์ `Mango-VPN-*` อื่นให้อัตโนมัติก่อน provision ด้วย) จากนั้นรัน:

```bash
python3 deploy/gns3/provision-gns3-lab.py --lab b2 --recreate --start-core --start-clients
```

สร้าง `Mango-VPN-TrackB2-AWS-VPC` (22 nodes, 21 links), เขียน `deploy/gns3/.local/b2-gateway.env` และ env ของ containers (`WG_SERVER_ENDPOINT=203.0.113.20:51820`, `VPN_DAEMON_URL=http://10.50.1.20:50051`, `SEED_ON_BOOT=true`), ตั้งค่า CHR ทั้งสี่ (`isp-a-router`, `isp-b-router`, `vpc-router`, `aws-igw`) และเริ่ม nodes ทั้งหมด: `rds-postgres`, `ecs-api`, `ecs-portal`, `aws-alb`, `ec2-wg-gateway` และ Windows VMs ใหม่สามเครื่อง `ecs-api` migrate และรัน `seed.js` กับ `seed-test-targets.js` ตอนบูต

ดูข้อมูลเข้าสู่ระบบโดยไม่ใส่ค่าลงเอกสาร:

```bash
jq -r '{admin_user: .seed_admin_username, admin_pass: .seed_admin_password, mikrotik_pass: .mikrotik_admin_password}' deploy/gns3/.local/lab-secrets.json
```

### B2.2 ค้นหา OOB IP และ Sync Gateway

รอ cloud-init ของ `ec2-wg-gateway` เสร็จ แล้วค้นหา OOB address บน `virbr0` และรอ SSH:

```bash
GATEWAY_OOB_IP="$(ip neigh show dev virbr0 | awk '$1 ~ /^192\.168\.122\./ && $NF != "FAILED" && $NF != "INCOMPLETE" {print $1; exit}')"
echo "GATEWAY_OOB_IP=$GATEWAY_OOB_IP"
until ssh -i deploy/gns3/.local/lab_ed25519 -o StrictHostKeyChecking=accept-new -o ConnectTimeout=3 "lab@${GATEWAY_OOB_IP}" true 2>/dev/null; do sleep 5; done
```

หาก `ip neigh` ยังไม่มี IP ให้ตรวจ `/var/lib/libvirt/dnsmasq/virbr0.status` หรือรัน `ip -br addr` ใน GNS3 telnet console ของ `ec2-wg-gateway` แล้วส่ง IP เองเป็น `./deploy/gns3/sync-lab.sh b2 <IP>` จากนั้น:

```bash
./deploy/gns3/sync-lab.sh b2
```

สคริปต์ติดตั้ง `/opt/mango-gateway/.env` ด้วย mode `0600`, ส่ง `docker save mango-gns3-gateway:local` ผ่าน SSH เข้า `sudo docker load`, เริ่ม `/opt/mango-gateway/docker-compose.yml` (`mango-b2-vpn-gateway`) และรอ `http://10.50.1.20:50051/health` ไม่ได้รัน seed เพราะ `ecs-api` seed `rds-postgres` ตอนบูตด้วย `SEED_ON_BOOT=true` แล้ว

### B2.3 ตรวจ AWS Split-VPC, `aws-igw` และ egress

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh status
ping -c1 203.0.113.2
ping -c1 203.0.113.20
curl --fail --cacert deploy/gns3/.local/lab-ca.crt --resolve vpn.mango.lab:443:203.0.113.10 https://vpn.mango.lab/health
ssh -i deploy/gns3/.local/lab_ed25519 "lab@${GATEWAY_OOB_IP}" 'sudo docker ps --format "table {{.Names}}\t{{.Status}}"'
./deploy/gns3/vpc-internet.sh b2 status
```

Host status ควร ping `.10`, `.21`, `.22` ได้ และ ping `.2` (aws-igw), `.20` (WireGuard EIP) ผ่าน HTTPS health ตรวจเส้นทาง `aws-igw` dst-nat → `aws-alb` `10.50.1.10` → `ecs-api` `10.50.10.11` → `rds-postgres` `10.50.10.13`; หาก `ecs-api` ยัง seed อยู่ให้ตรวจ container console logs ใน GNS3 GUI คำสั่ง `docker ps` ตรวจ gateway container; egress เริ่ม `vpc-internet: on` และสคริปต์สลับ firewall filter `vpc-internet-egress` บน `aws-igw`

### B2.4 ตรวจการแยกโซนก่อนต่อ VPN

บน **B2 `client-win11`** เปิด VNC console แล้วรัน PowerShell:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

ทุกคำสั่งควรได้ `TcpTestSucceeded : False`

จากนั้นเปิด URL ภายในทั้งสามใน Microsoft Edge: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/` และ `http://client.internal.mango.lab/` แต่ละ URL ควรหมดเวลาพร้อม `ERR_CONNECTION_TIMED_OUT` จนกว่า tunnel จะทำงาน

### B2.5 Onboard `admin-win11`, enroll TOTP และสร้างบัญชี

ที่ **B2 `admin-win11`** เปิด PowerShell as Administrator และติดตั้ง CA ใหม่สำหรับโปรเจกต์นี้:

```powershell
irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 -OutFile setup-windows.ps1
Set-ExecutionPolicy -Scope Process Bypass
.\setup-windows.ps1
```

ใน Edge เปิด `https://vpn.mango.lab`, ลงชื่อเข้า `admin` ด้วยรหัสใน `lab-secrets.json` และ enroll TOTP ใหม่ในฐานข้อมูล B2 `rds-postgres` ดาวน์โหลด `mango-agent-setup-<version>.exe` จาก Help tab หรือ `https://vpn.mango.lab/downloads/`, รัน GUI installer, ยอมรับ `C:\Program Files\MangoVPN` และกำหนด **API URL** `https://vpn.mango.lab` (หรือใช้ `.\setup-windows.ps1 -InstallAgent` สำหรับติดตั้งแบบ silent `/S` ซึ่งข้ามหน้า API URL)

ตรวจ tray แล้วใน **VPN Connect** คลิก **Pair Agent (One Click)** → **Approve** → **Connect VPN** จากนั้นแท็บ **Users** สร้าง `staff01` (`staff01@mangovpn.local`, role `STAFF`) และ `client01` (`client01@mangovpn.local`, role `CLIENT`) ด้วยรหัสผ่านที่แข็งแรงอย่างน้อย 12 ตัวอักษร

### B2.6 Onboard `staff-win10` และ `client-win11`

แต่ละ VM มี OS disk และ agent identity แยกกัน ทำขั้นตอนต่อไปนี้ครบทั้งสองเครื่องของ **B2**:

- **B2 `staff-win10` (ISP-B)**: PowerShell as Administrator รันสคริปต์ CA ด้านบน → Edge ไป `https://vpn.mango.lab` → ล็อกอิน `staff01` และ enroll TOTP ของ B2 → ดาวน์โหลด/ติดตั้ง `mango-agent-setup-<version>.exe` ด้วย API URL `https://vpn.mango.lab` → **Pair Agent (One Click)** → **Approve** → **Connect VPN**
- **B2 `client-win11` (ISP-A)**: ติดตั้ง CA บน VM นี้แยกต่างหาก → Edge ไป `https://vpn.mango.lab` → ล็อกอิน `client01` และ enroll TOTP ของ B2 → ติดตั้ง Agent ด้วย API URL เดียวกัน → **Pair Agent (One Click)** → **Approve** → **Connect VPN**

ตรวจ tray ของ B2 ทั้งสาม VM ว่าแสดง `Connected: 10.13.13.x`

### B2.7 ตรวจ WireGuard, multi-ISP, RBAC และ nftables

ตรวจ peer ที่ `ec2-wg-gateway`:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 "lab@${GATEWAY_OOB_IP}" 'sudo docker exec mango-b2-vpn-gateway wg show'
sudo tcpdump -ni virbr-gns3 udp port 51820
```

ควรมี 3 peers และ recent handshakes: ISP-A ใช้ endpoint `203.0.113.21:<port>`, ISP-B ใช้ `203.0.113.22:<port>`; tcpdump เห็น UDP ระหว่าง `.21`/`.22` กับ `203.0.113.20.51820` ซึ่งยืนยัน WG EIP ผ่าน `aws-igw` dst-nat ไป `10.50.1.20` แยกจาก ALB HTTPS ที่ `203.0.113.10:443`

ตรวจ RBAC บน B2 Windows VMs โดยตรวจด้วยเบราว์เซอร์ก่อน แล้วตามด้วยการตรวจด้วย CLI แบบเลือกทำ ทั้งสองแบบอ้างอิงกับตารางด้านล่าง

**การตรวจด้วยเบราว์เซอร์ใน Edge (วิธีหลัก):** บน B2 Windows VM แต่ละเครื่อง เปิด `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/` และ `http://client.internal.mango.lab/` ใน Microsoft Edge ผ่าน HTTP โซนที่ได้สิทธิ์จะแสดงแอปเต็มรูปแบบ พร้อม `Client VPN IP: 10.13.13.x` ในการ์ด **Live VPN diagnostics** โซนที่ถูกปฏิเสธเมื่อพิมพ์ URL ใน address bar จะหมดเวลาพร้อม `ERR_CONNECTION_TIMED_OUT` ส่วนการคลิกจากตัวสลับโซนจะแสดง overlay **403 — Not Authorized** URL แบบ IP โดยตรงหมดเวลาใน address bar เช่นเดียวกัน

**การตรวจด้วย CLI (ทางเลือก):** ลูป PowerShell นี้เป็นการตรวจอัตโนมัติแทนการดูด้วยเบราว์เซอร์ ไม่ใช่การทดสอบหลัก ให้รันบนแต่ละ B2 VM:

```powershell
foreach ($t in '10.99.0.10','10.20.0.10','10.30.0.10') {
  Test-NetConnection $t -Port 80 | Select-Object RemoteAddress, TcpTestSucceeded
  try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://$t/health.json").StatusCode } catch { "blocked: $($_.Exception.Message)" }
}
```


| Windows VM (role) | `10.99.0.10` admin | `10.20.0.10` staff | `10.30.0.10` client |
|---|---|---|---|
| `admin-win11` (ADMIN) | Allowed | Allowed | Allowed |
| `staff-win10` (STAFF) | Denied | Allowed (HTTP/HTTPS) | Allowed (HTTP/HTTPS) |
| `client-win11` (CLIENT) | Denied | Denied | Allowed (HTTP/HTTPS) |

ตรวจ rules บน Gateway:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 "lab@${GATEWAY_OOB_IP}" 'sudo docker exec mango-b2-vpn-gateway nft list table inet mango_vpn'
```

### B2.8 ทดสอบ Admin disconnect และ revoke

บน **B2 `admin-win11`** → **Sessions** → **Disconnect** active session ของ `client01` จากนั้นตรวจ `wg show` บน `ec2-wg-gateway` ด้วยคำสั่งข้างต้น: `ecs-api` (`10.50.10.11`) สั่ง `mango-b2-vpn-gateway` (`10.50.1.20:50051`) ลบ peer ของ `client01` ทันที และ B2 `client-win11` เข้า `http://10.30.0.10/` ไม่ได้ ก่อนเชื่อมใหม่ให้คลิก **Disconnect VPN** ที่ tray/Portal การเลือก **Devices → Revoke** จะบล็อก fingerprint ของ VM นั้นอย่างถาวร จนกว่าจะติดตั้งใหม่/reset agent identity ใน `C:\ProgramData\MangoVPN\config.json`

ตรวจ peer ที่ `ec2-wg-gateway` หลัง disconnect:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 "lab@${GATEWAY_OOB_IP}" 'sudo docker exec mango-b2-vpn-gateway wg show'
```

---

## สลับระหว่าง Lab และปิดระบบ

### สลับ Lab

1. ตัด active client sessions แล้วหยุดโปรเจกต์ที่กำลังทำงานใน GNS3 GUI (หรือให้ `--recreate` ปิดโปรเจกต์อื่นก่อน provision)
2. หากต้องเปิด lab เดิมโดยไม่ลบ VM/DB ให้เปิด `Mango-VPN-TrackB1-SingleEC2` หรือ `Mango-VPN-TrackB2-AWS-VPC` ใน GUI และเริ่ม nodes ทั้งหมด หรือใช้ `--start-core --start-clients` เมื่อต้องการ provision/reconfigure routers จากนั้นรัน `./deploy/gns3/sync-lab.sh <b1|b2>` หาก config/images เปลี่ยน
3. หากต้องการสร้างใหม่ทั้งหมด รัน `python3 deploy/gns3/provision-gns3-lab.py --lab <b1|b2> --recreate --start-core --start-clients` แล้วตามด้วย `./deploy/gns3/sync-lab.sh <b1|b2>`

### ปิดระบบและล้างไฟล์

1. ตัด VPN บน clients แล้วหยุดโปรเจกต์ GNS3 ที่กำลังทำงาน (B1 และ B2 เป็นคนละโปรเจกต์)
2. ถอด pseudo-ISP บน host: `sudo ./deploy/gns3/host-pseudo-isp.sh down`
3. เมื่อล้างทั้งสอง lab แล้วและไม่ต้องใช้ไฟล์อีก ให้ลบ `deploy/gns3/.local/` ซึ่งมี CA key, server cert, `lab_ed25519` และ `lab-secrets.json`
4. เลือกทำเฉพาะเมื่อต้องการลบ GNS3 bridge ถาวร: `sudo virsh net-destroy gns3-lab && sudo virsh net-undefine gns3-lab`

---

← ก่อนหน้า: [Track A: รันในเครื่อง (Local Dev)](01-track-a-local-dev.md) | 📚 [สารบัญคู่มือ](README.md) | ถัดไป: [Track C: การ Deploy บน Cloud](03-track-c-cloud-deployment.md) →
