> 🌐 **Language / ภาษา**: [🇬🇧 English](../../en/tutorial/02-track-b-gns3-mock-cloud.md) | **🇹🇭 ภาษาไทย**
>
> 🏠 [สารบัญคู่มือ](README.md) › [00 ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) › [01 Track A](01-track-a-local-dev.md) · **02 Track B** · [03 Track C](03-track-c-cloud-deployment.md) · [04 การทดสอบ](04-testing-playbook.md) · [05 การแก้ไขปัญหา](05-troubleshooting-and-reference.md) · [06 ภาคผนวก](06-appendix-local-docker-smoke-test.md)

---

# 🌩️ Track B: ห้องแล็บ GNS3 จำลองคลาวด์

Track B พิสูจน์เส้นทาง Zero-Trust แบบครบวงจรด้วย WireGuard และ `nftables` ใน **โปรเจกต์ GNS3 เดียว** ชื่อ `Mango-VPN-TrackB` แล็บจำลอง ISP สองราย, Windows client desktop สามเครื่อง และคลาวด์หนึ่งแห่ง ใช้ของจริงในจุดที่สำคัญ: อุโมงค์ WireGuard จริง, นโยบาย `nftables` ตามบทบาทจริง และ Windows Agent ตัวจริงที่ติดตั้งแบบเดียวกับที่ผู้ใช้ติดตั้ง แล็บนี้เป็น proof of concept แบบเรียบง่าย ไม่มี vendor firewall simulator และไม่มี monitoring stack มี desktop สามเครื่องที่ครอบคลุมทุกบทบาท: ADMIN หนึ่ง, STAFF หนึ่ง และ customer (บทบาท `CUSTOMER`) หนึ่ง ล้วนเป็น Windows

คลาวด์คือ Linux VM แบบ EC2 เครื่องเดียวชื่อ `cloud-ec2-server` รัน control plane ทั้งหมดด้วย Docker Compose: Postgres, WireGuard gateway, API, portal และ Caddy

ดูค่าทางเทคนิคทั้งหมด (address, script flag และชื่อ container) ได้ที่ [เอกสารอ้างอิง GNS3](../deploy/gns3.md) ส่วนบทนี้อธิบายว่าแล็บพิสูจน์อะไร และลำดับขั้นตอนการทำงาน

## 1. สิ่งที่แล็บนี้พิสูจน์

| ข้อที่พิสูจน์ | วิธีตรวจสอบ |
|---|---|
| ก่อนมี tunnel โซน private เข้าไม่ถึงจาก client desktop | ขั้นตอน 1.4 การแยกโซนก่อนต่อ VPN |
| Windows client จาก ISP ใดก็ได้ สามารถติดตั้ง Agent, จับคู่จาก Portal และได้อุโมงค์ WireGuard จริง | ขั้นตอน 1.6 เชื่อมต่อจาก desktop ทั้งสามเครื่อง |
| Gateway บังคับนโยบายตามบทบาทด้วย nftables แต่ละบทบาทจึงเข้าถึงเฉพาะโซนของตน | ขั้นตอน 1.7 ตาราง RBAC |
| นโยบายเดียวกันยังคงถูกต้องสำหรับ desktop สองเครื่องที่ใช้ switch ISP ตัวเดียวกันและ NAT address เดียวกัน เพราะความน่าเชื่อถือมาจาก WireGuard peer key และบทบาทใน nftables ไม่ใช่ตำแหน่งบนเครือข่าย | ขั้นตอน 1.6 และ 1.7 ที่ `admin-win11` และ `customer-win11` |
| control plane ทั้งหมดรันครบวงจรบน Linux server เครื่องเดียว | ขั้นตอน 1.3 ตรวจ cloud stack |

> **ตำแหน่งบนเครือข่ายไม่ได้ให้ความน่าเชื่อถือ** `admin-win11` (ADMIN) และ `customer-win11` (CUSTOMER) อยู่บน switch ISP-A ตัวเดียวกัน (`isp-a-sw`, `192.168.10.0/24`) และออกสู่แล็บผ่าน NAT address เดียวกันคือ `203.0.113.21` แล็บถือว่าทั้งคู่เป็น external endpoint ที่ไม่น่าเชื่อถือ สิ่งที่แยกสองเครื่องนี้ออกจากกันไม่ใช่ตำแหน่งบนเครือข่าย แต่เป็น WireGuard peer key ที่แต่ละเครื่องยื่นให้ และนโยบาย `nftables` ตามบทบาทที่ gateway ติดตั้งให้ peer นั้น `admin-win11` เป็น remote ADMIN desktop ซึ่งต่างจาก `target-admin` (เป้าหมายเว็บโซน admin ที่ `10.99.0.10`) และต่างจาก portal control plane ที่รันบน `cloud-ec2-server`

## 2. ภาพรวมของแล็บในพริบตา

| มิติ | ค่า |
|---|---|
| ชื่อโปรเจกต์ GNS3 | `Mango-VPN-TrackB` |
| ขนาดโทโพโลยี | 15 nodes, 14 links |
| รูปแบบ Cloud | `cloud-ec2-server` Linux VM แบบ EC2 เครื่องเดียวรัน Docker Compose |
| Public IP ของ Portal / API | `203.0.113.10:443` ผ่าน `mango-gns3-caddy` |
| WireGuard UDP endpoint | `203.0.113.10:51820` บน `cloud-ec2-server` |
| ฐานข้อมูล | คอนเทนเนอร์ `mango-gns3-postgres` |
| การ Seed | `sync-lab.sh` รัน `seed.js` และ `seed-test-targets.js` |
| SSH เข้า Gateway | `lab@203.0.113.10` |

> **ส่วนที่ใช้ร่วมกันบน Linux host**
> - bridge `virbr-gns3` (`203.0.113.1/24`), TAP `mango-inet0` และ `mango_pseudo_isp` nftables NAT (`deploy/gns3/host-pseudo-isp.sh`)
> - IP plan `203.0.113.0/24` ดังนั้น `provision-gns3-lab.py` จะปิดโปรเจกต์ `Mango-VPN-*` อื่นที่เปิดอยู่ก่อน provisioning
> - ไฟล์ที่สร้างใน `deploy/gns3/.local/` เช่น lab CA, lab secrets และ SSH key
> - QEMU base images และ seed ISO ใน `~/GNS3/images/QEMU/`

## 3. เว็บแอปภายในทั้งสามโซนที่ใช้ตรวจสอบ

แต่ละ zone target เป็น Nginx container ที่เสิร์ฟเว็บแอปภายในและ endpoint `/health.json` ให้ตรวจสอบแล็บด้วยสายตาใน **Microsoft Edge ผ่าน HTTP** โดยใช้ชื่อ DNS ภายใน `/health.json` ใช้กับการตรวจสอบด้วย CLI แบบเลือกทำ และใช้กับการ์ด diagnostics แบบสดของหน้าเว็บ

นโยบาย `nftables` ของ gateway อนุญาต **ทั้ง** พอร์ต 80 และ 443 สำหรับบทบาทที่เข้าได้ และทุก zone target ฟังทั้งสองพอร์ต ให้ใช้ **HTTP พอร์ต 80** สำหรับการตรวจด้วยเบราว์เซอร์ เพราะ lab CA เซ็นชื่อเฉพาะ `vpn.mango.lab` ไม่ได้เซ็นชื่อ `*.internal.mango.lab` การเปิด `https://…internal…` จึงจะขึ้นคำเตือน certificate ส่วน HTTPS listener ยังคงเปิดไว้เพื่อให้ตาราง RBAC สะท้อนว่านโยบายไฟร์วอลล์อนุญาตทั้งสองพอร์ต

| โซน | ชื่อหน้า (title) | URL ภายใน | Address | สีหลัก | ป้าย | บทบาทที่เข้าได้ |
|---|---|---|---|---|---|---|
| `admin` | Admin Infrastructure Console | `http://admin.internal.mango.lab/` | `10.99.0.10` | โทนชมพู Rose (`#fb7185`) บนพื้นหลังมืด | `ADMIN ONLY` | ADMIN เท่านั้น |
| `staff` | Staff Internal Workspace | `http://staff.internal.mango.lab/` | `10.20.0.10` | โทนเหลืองอำพัน Amber (`#f59e0b`) พร้อมไฮไลต์ Sky (`#38bdf8`) | `ADMIN + STAFF` | ADMIN และ STAFF |
| `customer` | Customer Shared Portal | `http://customer.internal.mango.lab/` | `10.30.0.10` | โทนเขียวมรกต Emerald (`#34d399`) พร้อมไฮไลต์ Teal (`#2dd4bf`) | `ALL VPN ROLES` | ADMIN, STAFF และ CUSTOMER |

URL แบบ IP โดยตรง เช่น `http://10.99.0.10/` ให้ผลเหมือนกัน ทุกหน้ามีองค์ประกอบดังนี้:

- แบนเนอร์ **Connected via Mango VPN** ในส่วน hero ข้อความคงที่คือ "WireGuard tunnel is active" แบนเนอร์นี้ไม่ได้แสดง IP
- **ตัวสลับโซนข้ามโซน** บนแถบด้านบน มีปุ่ม Admin, Staff, Customer พร้อม IP ของแต่ละโซน โซนปัจจุบันจะถูกไฮไลต์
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

## Part 0: เตรียม Linux host และ GNS3 (ทำครั้งเดียว)

ทำขั้นตอน Part 0 บน Linux GNS3 host ก่อนเริ่ม Part 1 คำสั่ง build และ provision ด้านล่างให้รันจากราก repository

### 0.1 ติดตั้งเครื่องมือที่จำเป็นบน Linux host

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

### 0.2 สร้าง persistent host bridge `virbr-gns3`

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

นอกจาก `virbr-gns3` แล้ว ให้ตรวจว่า libvirt default NAT network และ bridge `virbr0` ทำงานอยู่ด้วย เพราะ `oob-nat` และ OOB SSH ของ `cloud-ec2-server` ใช้เครือข่ายนี้

### 0.3 ดาวน์โหลด Ubuntu 24.04 cloud image

```bash
mkdir -p ~/GNS3/images/QEMU
curl -fsSL -o ~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2 https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img
qemu-img info ~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2
```

### 0.4 ดาวน์โหลดและนำเข้า MikroTik CHR template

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

### 0.5 นำเข้า Windows 11 และ Windows 10 templates

ใน **Edit → Preferences → QEMU VMs → New** สร้าง templates และเปิด linked clone ทั้งคู่ Provisioner จับคู่ `admin-win11` และ `customer-win11` จากชื่อ QEMU template หรือ `hda_disk_image` ที่มี `tiny11`; ใช้ `--win11-template "<exact name>"` เมื่อต้องการระบุเอง ส่วน `staff-win10` ค้นชื่อที่มี `win10` หรือ `windows 10`; ใช้ `--win10-template "<exact name>"` หากจำเป็น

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

### 0.6 Build Docker image เป้าหมาย, lab assets และ cloud-init seed

`build-images.sh` เรียก `build-lab-assets.sh` ก่อนเสมอ: หากยังไม่มีจะสร้าง `deploy/gns3/.local/lab-ca.crt` และ `.key`, ออก `lab-server.crt` ที่ SAN `DNS:vpn.mango.lab,IP:203.0.113.10`, cross-compile/package `mango-agent-setup-<version>.exe`, `SHA256SUMS.txt`, `setup-windows.ps1` และ `agent-release.env`; จากนั้น build Docker image `:local` เพียงหนึ่งรายการที่ host ต้องการ คือ `mango-gns3-target` ซึ่งเป็น GNS3 Docker node ของ zone targets ส่วน container ของ control plane (`mango-gns3-postgres`, `mango-gns3-vpn-gateway`, `mango-gns3-api`, `mango-gns3-portal` และ `mango-gns3-caddy`) ไม่ได้ build ที่นี่ แต่จะ build จากซอร์สบน `cloud-ec2-server` ระหว่างรัน `sync-lab.sh`

```bash
./deploy/gns3/build-images.sh
```

รัน `build-lab-assets.sh` แยกเดี่ยวเฉพาะเมื่อต้องการ refresh installer/setup bundle โดยไม่ build target image ใหม่ หากใช้ `--force-ca` เพื่อหมุน CA ต้องรัน `build-images.sh` ซ้ำอีกครั้ง และต้อง trust CA ใหม่บน Windows VM ทุกเครื่อง

จากนั้นสร้าง disk, seed ISO และ SSH keypair:

```bash
./deploy/gns3/build-control-seed.sh
```

สคริปต์สร้าง `~/GNS3/images/QEMU/mango-ubuntu-24.04-25g.qcow2` (ขยายเป็น 25G), `cloud-ec2-seed.iso` และ `deploy/gns3/.local/lab_ed25519` (`.pub`) ตรวจสอบ:

```bash
docker images 'mango-gns3-*'
ls -lh ~/GNS3/images/QEMU/*seed.iso ~/GNS3/images/QEMU/mango-ubuntu-24.04-25g.qcow2 deploy/gns3/.local/lab_ed25519
```

### 0.7 เปิด pseudo-ISP และ preflight

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh up
sudo ./deploy/gns3/host-pseudo-isp.sh status
```

สถานะควรแสดง `203.0.113.1/24` บน `virbr-gns3`, TAP `mango-inet0`, `ip_forward: 1` และตาราง nftables `mango_pseudo_isp` การ ping ไปยัง lab nodes อาจไม่ผ่านจนกว่าโปรเจกต์จะทำงาน ซึ่งเป็นเรื่องปกติ ตรวจแผนโดยไม่เปลี่ยน GNS3:

```bash
python3 deploy/gns3/provision-gns3-lab.py --dry-run
```

คาดว่าจะเห็น `Dry run OK for Mango-VPN-TrackB:` พร้อม `Nodes (15)` และ `Links (14)`

---

## Part 1: ตัวแล็บ (`Mango-VPN-TrackB`)

Part 1 รัน whole control plane บน Linux VM เครื่องเดียวชื่อ `cloud-ec2-server` ซึ่งรัน Docker Compose ทำ Part 0 ให้เสร็จก่อน

```mermaid
flowchart LR
    host_isp["host-isp: virbr-gns3 203.0.113.1, TAP mango-inet0"] --- internet_sw["internet-sw: 203.0.113.0/24"]
    internet_sw --- isp_a["isp-a-router: ether1 203.0.113.21, ether2 192.168.10.1/24"]
    isp_a --- isp_a_sw["isp-a-sw"]
    isp_a_sw --- admin["admin-win11"]
    isp_a_sw --- client["customer-win11"]
    internet_sw --- isp_b["isp-b-router: ether1 203.0.113.22, ether2 192.168.20.1/24"]
    isp_b --- isp_b_sw["isp-b-sw"]
    isp_b_sw --- staff["staff-win10"]
    internet_sw --- server["cloud-ec2-server: eth0 203.0.113.10, eth1 172.28.0.2/24, eth2 DHCP via oob-nat"]
    oob_nat["oob-nat"] --- server
    server --- compose["Docker Compose network 172.29.0.0/24: mango-gns3-caddy, mango-gns3-portal, mango-gns3-api, mango-gns3-postgres, mango-gns3-vpn-gateway (172.29.0.10)"]
    server --- vpc_router["vpc-router: ether1 172.28.0.1/24, ether2 10.99.0.1/24, ether3 10.20.0.1/16, ether4 10.30.0.1/24"]
    vpc_router --- target_admin["target-admin: 10.99.0.10"]
    vpc_router --- target_staff["target-staff: 10.20.0.10"]
    vpc_router --- target_client["target-customer: 10.30.0.10"]
```

### 1.1 Provision และเริ่มโปรเจกต์

```bash
python3 deploy/gns3/provision-gns3-lab.py --recreate --start-core --start-clients
```

คำสั่งสร้าง `Mango-VPN-TrackB` (15 nodes, 14 links) โดยปิดโปรเจกต์ `Mango-VPN-*` อื่นที่เปิดอยู่ก่อน; สร้าง secrets ใน `deploy/gns3/.local/lab-secrets.json` และเขียน `deploy/gns3/.local/lab.env` (`WG_SERVER_ENDPOINT=203.0.113.10:51820`, `WG_DNS=""`); บูตและตั้งค่า `isp-a-router`, `isp-b-router`, `vpc-router` ผ่าน telnet console โดยตั้งรหัส `admin` เป็น `mikrotik_admin_password`; และเริ่ม core nodes กับ Windows VMs ทั้งสามเครื่อง

อ่านข้อมูลล็อกอินอย่างปลอดภัยโดยไม่ต้องคัดลอกค่าลงเอกสาร:

```bash
jq -r '{admin_user: .seed_admin_username, admin_pass: .seed_admin_password, mikrotik_pass: .mikrotik_admin_password}' deploy/gns3/.local/lab-secrets.json
```

กำหนดรหัสเองได้ด้วย `--admin-password`/`SEED_ADMIN_PASSWORD` (อย่างน้อย 12 ตัวอักษร) และ `--mikrotik-password`/`MIKROTIK_ADMIN_PASSWORD`

### 1.2 รอ cloud-init และ Sync stack

รอ `cloud-ec2-server` ตอบ ping/SSH ที่ `203.0.113.10`; cloud-init ติดตั้ง Docker, WireGuard และแพ็กเกจในครั้งแรก อาจใช้เวลา 1–3 นาที:

```bash
until ssh -i deploy/gns3/.local/lab_ed25519 -o StrictHostKeyChecking=accept-new -o ConnectTimeout=3 lab@203.0.113.10 true 2>/dev/null; do sleep 5; done
./deploy/gns3/sync-lab.sh
```

`sync-lab.sh` rsync repository, เขียน `.env` จาก `lab.env`, คัดลอก TLS certs และ `lab-setup/`, รัน `docker compose -f deploy/gns3/docker-compose.gns3.yml --env-file .env up -d --build` (container ของ control plane build จากซอร์สที่นี่), รอ `mango-gns3-api` healthy แล้วรัน `seed.js` (สร้าง roles, `admin`, ลงทะเบียน agent release `windows-x64`) และ `seed-test-targets.js` (12 Track B RBAC policies)

### 1.3 ตรวจ stack, routers และ egress

```bash
sudo ./deploy/gns3/host-pseudo-isp.sh status
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker ps --format "table {{.Names}}\t{{.Status}}"'
curl --fail --cacert deploy/gns3/.local/lab-ca.crt --resolve vpn.mango.lab:443:203.0.113.10 https://vpn.mango.lab/health
./deploy/gns3/vpc-internet.sh status
```

Host status ควรแสดง ping `203.0.113.10`, `203.0.113.21`, `203.0.113.22` เป็น `ok`; `docker ps` แสดงทั้งห้า containers: `mango-gns3-postgres`, `mango-gns3-vpn-gateway`, `mango-gns3-api`, `mango-gns3-portal`, `mango-gns3-caddy`; egress เริ่มต้นเป็น `on`

### 1.4 ตรวจการแยกโซนก่อนต่อ VPN

เปิด VNC console ของ `customer-win11` ใน GNS3 แล้วรัน PowerShell ก่อนเชื่อม Agent:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

ทั้งสามรายการควรได้ `TcpTestSucceeded : False` เพราะ ISP routers ปิดกั้น private RFC1918 destinations ไปทาง WAN ก่อนมี tunnel

จากนั้นเปิด URL ทั้งสามใน Microsoft Edge: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/` และ `http://customer.internal.mango.lab/` ก่อนมี tunnel แต่ละ URL ควรหมดเวลาพร้อม `ERR_CONNECTION_TIMED_OUT`

### 1.5 Onboard `admin-win11`, enroll TOTP และสร้างผู้ใช้

ที่ VNC console ของ `admin-win11` เปิด PowerShell **as Administrator** เพื่อติดตั้ง Lab Root CA ไปยัง `LocalMachine\Root`:

```powershell
irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 -OutFile setup-windows.ps1
Set-ExecutionPolicy -Scope Process Bypass
.\setup-windows.ps1
```

เปิด Edge ไป `https://vpn.mango.lab`, ลงชื่อเข้า `admin` ด้วย `seed_admin_password` จาก `lab-secrets.json` และทำ TOTP enrollment ให้เสร็จ (QR/Base32 key และรหัส 6 หลัก) ดาวน์โหลด `mango-agent-setup-<version>.exe` จาก Help tab หรือ `https://vpn.mango.lab/downloads/` / `http://vpn.mango.lab/lab-setup/` การดาวน์โหลดอาจใช้เวลาราวหนึ่งนาทีจากข้อจำกัด CHR Free 1 Mbps; หากไม่มี WireGuard for Windows installer จะดาวน์โหลดเมื่อติดตั้งครั้งแรก จึงต้องมี outbound internet

รัน installer GUI, ยอมรับ `C:\Program Files\MangoVPN`, ใส่ `https://vpn.mango.lab` ในหน้า **API URL** แล้วติดตั้งให้เสร็จ (ทางเลือก: `.\setup-windows.ps1 -InstallAgent` ติดตั้งแบบเงียบ `/S` โดยข้ามหน้า API URL และใช้ one-click `/pair` origin approval) ตรวจ tray เป็น `MANGO VPN v<version> - Disconnected` แล้วใน Portal → **VPN Connect** เลือก **Pair Agent (One Click)** → **Approve** → **Connect VPN** ควรเห็น `Connected: 10.13.13.2 (WireGuard)` และ tunnel `mango0`

ในฐานข้อมูลให้สร้างผู้ใช้เพิ่มในแท็บ **Users** (seed สร้างเฉพาะ `admin`): `staff01` / `staff01@mangovpn.local` / `STAFF` และ `customer01` / `customer01@mangovpn.local` / `CUSTOMER` (บทบาท customer) โดยกำหนดรหัสผ่านที่แข็งแรงอย่างน้อย 12 ตัวอักษร เก็บไว้เป็นความลับ

### 1.6 Onboard `staff-win10` และ `customer-win11`

แต่ละ VM เป็น linked clone ที่มี OS disk แยกจากเครื่องอื่น ทำ onboarding ทั้งหมดกับทั้งสองเครื่อง:

- **`staff-win10`** (ISP-B, `192.168.20.x`): PowerShell as Administrator รันคำสั่งติดตั้ง CA ด้านบน → Edge เปิด `https://vpn.mango.lab` → ลงชื่อเป็น `staff01` และ enroll TOTP → ติดตั้ง `mango-agent-setup-<version>.exe` โดยตั้ง API URL เป็น `https://vpn.mango.lab` → **Pair Agent (One Click)** → **Approve** → **Connect VPN**
- **`customer-win11`** (ISP-A, `192.168.10.x`): ติดตั้ง CA ด้วย PowerShell as Administrator → Edge เปิด `https://vpn.mango.lab` → ลงชื่อเป็น `customer01` และ enroll TOTP → ติดตั้ง installer เดียวกันโดยตั้ง API URL เป็น `https://vpn.mango.lab` → **Pair Agent (One Click)** → **Approve** → **Connect VPN**

จุดตรวจสอบ: tray ของทั้งสามเดสก์ท็อปแสดง `Connected: 10.13.13.x`

> **ทำไม `admin-win11` กับ `customer-win11` จึงยังทำงานต่างกัน** ทั้งคู่อยู่บน `isp-a-sw` และใช้ NAT address `203.0.113.21` ร่วมกัน มองจากเครือข่ายจึงเหมือน external client เหมือนกันทุกประการ gateway ไม่ได้สนใจว่าอยู่ที่ใด แต่สนใจว่า desktop นี้ยื่น WireGuard peer key ตัวไหน `admin-win11` ถือบทบาท ADMIN และ `customer-win11` ถือบทบาท CUSTOMER และ nftables ให้สิทธิ์โซนที่ต่างกันแก่แต่ละ peer ขั้นตอน 1.7 แสดงความต่างนั้น และอย่าลืมว่า `admin-win11` เป็น remote ADMIN desktop ไม่ใช่ admin zone target `target-admin` (`10.99.0.10`) และไม่ใช่ portal ที่รันบน `cloud-ec2-server`

หากเบราว์เซอร์เปิด `https://vpn.mango.lab` ไม่ได้ ให้ตรวจ DNS override บน ISP router ของ desktop และตรวจว่า container `mango-gns3-caddy` ทำงานอยู่ หาก installer เข้า Portal ไม่ได้ ให้ยืนยันว่า CA จากสเต็ปแรกอยู่ใน **LocalMachine\Root**

### 1.7 ตรวจ WireGuard, multi-ISP, RBAC และ nftables

ตรวจ peers บน `cloud-ec2-server`:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-gns3-vpn-gateway wg show'
```

ควรมี 3 peers (`10.13.13.2/32`, `.3/32`, `.4/32`) พร้อม recent handshake: สอง peers จาก ISP-A มี endpoint `203.0.113.21:<port>` (`admin-win11`, `customer-win11`) และหนึ่ง peer จาก ISP-B มี `203.0.113.22:<port>` (`staff-win10`) ตรวจ UDP จาก host:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

ควรเห็น UDP ระหว่าง `203.0.113.21`/`203.0.113.22` กับ `203.0.113.10.51820`

ทดสอบ RBAC ในแต่ละ VM โดยตรวจด้วยเบราว์เซอร์ก่อน แล้วตามด้วยการตรวจด้วย CLI แบบเลือกทำ ทั้งสองแบบอ้างอิงกับตารางด้านล่าง

**การตรวจด้วยเบราว์เซอร์ใน Edge (วิธีหลัก):** เปิด URL เหล่านี้ใน Microsoft Edge ผ่าน HTTP บนแต่ละ VM: `http://admin.internal.mango.lab/`, `http://staff.internal.mango.lab/` และ `http://customer.internal.mango.lab/` โซนที่ได้สิทธิ์จะแสดงแอปเต็มรูปแบบ และการ์ด **Live VPN diagnostics** จะแสดง `Client VPN IP: 10.13.13.x` โซนที่ถูกปฏิเสธเมื่อพิมพ์ URL ใน address bar จะหมดเวลาพร้อม `ERR_CONNECTION_TIMED_OUT` ส่วนการคลิกจากตัวสลับโซนจะแสดง overlay **403 — Not Authorized** แทน URL แบบ IP โดยตรง (`http://10.99.0.10/`, `http://10.20.0.10/`, `http://10.30.0.10/`) หมดเวลาใน address bar เช่นเดียวกัน

ตารางด้านล่างระบุว่าโซนที่อนุญาตให้เข้าถึงได้นั้นเข้าถึงได้บน **HTTP และ HTTPS** นโยบาย nftables เปิดพอร์ต 80 และ 443 และทุก zone target ฟังทั้งสองพอร์ต การตรวจด้วยเบราว์เซอร์ใช้พอร์ต 80 (HTTP ธรรมดา) เพราะ lab CA ครอบคลุมเฉพาะ `vpn.mango.lab` ชื่อ `*.internal.mango.lab` จึงไม่มี certificate ที่เชื่อถือได้ คำว่า "Allowed (HTTP/HTTPS)" จึงหมายถึงนโยบายไฟร์วอลล์ ไม่ได้บังคับให้ต้องทำขั้นตอน HTTPS

**การตรวจด้วย CLI (ทางเลือก):** ลูป PowerShell นี้เป็นการตรวจอัตโนมัติแทนการดูด้วยเบราว์เซอร์ ไม่ใช่การทดสอบหลัก ให้รันบนแต่ละ VM:

```powershell
foreach ($t in '10.99.0.10','10.20.0.10','10.30.0.10') {
  Test-NetConnection $t -Port 80 | Select-Object RemoteAddress, TcpTestSucceeded
  try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 "http://$t/health.json").StatusCode } catch { "blocked: $($_.Exception.Message)" }
}
```

| Windows VM (role) | `10.99.0.10` admin | `10.20.0.10` staff | `10.30.0.10` customer (customer) |
|---|---|---|---|
| `admin-win11` (ADMIN) | Allowed | Allowed | Allowed |
| `staff-win10` (STAFF) | Denied | Allowed (HTTP/HTTPS) | Allowed (HTTP/HTTPS) |
| `customer-win11` (CUSTOMER) | Denied | Denied | Allowed (HTTP/HTTPS) |

สังเกตแถวแรกกับแถวที่สาม: `admin-win11` และ `customer-win11` ใช้เส้นทางเครือข่ายเดียวกัน แต่มีเพียง peer ของ ADMIN เท่านั้นที่เข้าโซน admin ได้

ตรวจ policy ที่ใช้จริง:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-gns3-vpn-gateway nft list table inet mango_vpn'
```

### 1.8 ทดสอบ Admin disconnect และ revoke

บน `admin-win11` ไปที่ **Sessions** แล้วคลิก **Disconnect** ใน active session ของ `customer01` จากนั้นตรวจ `wg show` อีกครั้งด้วยคำสั่ง 1.7: peer ของ `customer01` ควรถูกลบจาก `wg0` ทันที และ `customer-win11` เข้า `http://10.30.0.10/` ไม่ได้ ก่อน reconnect ให้คลิก **Disconnect VPN** ที่ tray หรือ Portal เพื่อ sync สถานะ Agent การกด **Devices → Revoke** จะระงับ `deviceFingerprint` ของ VM นั้นถาวร จนกว่าจะติดตั้งใหม่/reset agent identity ใน `C:\ProgramData\MangoVPN\config.json`

ตรวจ peer ที่ `cloud-ec2-server` หลัง disconnect:

```bash
ssh -i deploy/gns3/.local/lab_ed25519 lab@203.0.113.10 'docker exec mango-gns3-vpn-gateway wg show'
```

---

## ปิดระบบและล้างไฟล์

1. ตัด VPN บน clients แล้วหยุดโปรเจกต์ GNS3 ใน GUI
2. ถอด pseudo-ISP บน host: `sudo ./deploy/gns3/host-pseudo-isp.sh down`
3. เมื่อไม่ต้องใช้ไฟล์อีก ให้ลบ `deploy/gns3/.local/` ซึ่งมี CA key, server cert, `lab_ed25519` และ `lab-secrets.json`
4. เลือกทำเฉพาะเมื่อต้องการลบ GNS3 bridge ถาวร: `sudo virsh net-destroy gns3-lab && sudo virsh net-undefine gns3-lab`

สำหรับตารางแก้ไขปัญหาและขั้นตอนปิดระบบแบบเต็ม ดู[บทที่ 05](05-troubleshooting-and-reference.md#track-b-gns3) และสำหรับทุก flag, address และไฟล์ ดู[เอกสารอ้างอิง GNS3](../deploy/gns3.md)

---

← ก่อนหน้า: [Track A: รันในเครื่อง (Local Dev)](01-track-a-local-dev.md) | 📚 [สารบัญคู่มือ](README.md) | ถัดไป: [Track C: การ Deploy บน Cloud](03-track-c-cloud-deployment.md) →
