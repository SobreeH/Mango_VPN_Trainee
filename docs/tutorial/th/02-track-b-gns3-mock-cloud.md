> 🌐 **Language / ภาษา**: [🇬🇧 English](../02-track-b-gns3-mock-cloud.md) | **🇹🇭 ภาษาไทย**

← ก่อนหน้า: [Track A: รันในเครื่อง (Local Dev)](01-track-a-local-dev.md) | 📚 [สารบัญคู่มือ](../../../TUTORIAL.th.md) | ถัดไป: [Track C: การ Deploy บน Cloud](03-track-c-cloud-deployment.md) →

# 🌩️ Track B: ห้องปฏิบัติการ GNS3 Mock Cloud

Track B รันเส้นทางการเข้าถึงระยะไกลของ MANGO VPN บนห้องปฏิบัติการ GNS3 ที่จำลอง ISP สองราย เดสก์ท็อปของไคลเอนต์หกเครื่อง และ Cloud ส่วนประกอบจริงทำงานในจุดที่สำคัญ ได้แก่ อุโมงค์ WireGuard จริง นโยบายบทบาทด้วย nftables จริง และ Go agent จริงบนเดสก์ท็อป Windows และ Linux ห้องปฏิบัติการนี้เป็นต้นแบบแบบกะทัดรัด ไม่มีตัวจำลองไฟร์วอลล์ของผู้ผลิต และไม่มี Stack สำหรับมอนิเตอร์ เดสก์ท็อปทั้งหกเครื่องครอบคลุมทุกบทบาทบนทั้งสองระบบปฏิบัติการ ได้แก่ ADMIN สองเครื่อง STAFF สองเครื่อง และ CLIENT สองเครื่อง โดยแต่ละบทบาทมีเดสก์ท็อป Windows หนึ่งเครื่องและ Linux หนึ่งเครื่อง

เอกสารอ้างอิงฉบับเต็ม รวมทุกที่อยู่ IP, แฟล็กของสคริปต์ และชื่อคอนเทนเนอร์ อยู่ที่ [`deploy/gns3/README.md`](../../../deploy/gns3/README.md) บทนี้อธิบายว่า lab พิสูจน์อะไรบ้าง และเดินตามลำดับการทำงาน

## 1. Lab พิสูจน์อะไร

| สิ่งที่ยืนยัน | วิธีตรวจสอบ |
|---|---|
| ก่อนมีอุโมงค์ เดสก์ท็อปของไคลเอนต์เข้าถึงโซนส่วนตัวไม่ได้ | ขั้นที่ 6 การแยกตัวก่อนเชื่อมต่อ |
| ไคลเอนต์ที่อยู่หลัง ISP ทั้งสองฝั่ง ไม่ว่าจะเป็น Windows หรือ Linux เชื่อมต่อผ่าน agent และได้อุโมงค์ WireGuard จริง | ขั้นที่ 6 เชื่อมต่อจากเดสก์ท็อปหกเครื่อง |
| Gateway บังคับใช้นโยบายบทบาทด้วย nftables ทำให้แต่ละบทบาทเข้าถึงได้เฉพาะโซนของตน ไม่ว่าเดสก์ท็อปจะใช้ระบบปฏิบัติการใด | ขั้นที่ 6 เมทริกซ์ RBAC |
| ระบบควบคุมทำงานได้ในสองรูปแบบ คือเซิร์ฟเวอร์ Linux เครื่องเดียว (Lab 1) และ VPC แบบ AWS (Lab 2) | รันทั้งสอง lab |

## 2. ภาพรวมโทโพโลยี

```
            ISP จำลอง 203.0.113.0/24 (host bridge virbr-gns3, 203.0.113.1)
           ┌───────────────────────┬────────────────────────┐
     isp-a-router               isp-b-router        cloud (Lab 1 หรือ Lab 2)
     WAN 203.0.113.21           WAN 203.0.113.22     จุดเชื่อม VPN 203.0.113.10 / .20
     LAN 192.168.10.0/24        LAN 192.168.20.0/24
     admin-win11                admin-debian
     staff-lubuntu              staff-win10
     client-win11               client-mint
```

- **ISP-A** (บ้านหรือออฟฟิศ, `192.168.10.0/24`): `admin-win11` (Windows 11), `staff-lubuntu` (Lubuntu 26.04) และ `client-win11` (Windows 11)
- **ISP-B** (ทำงานระยะไกลหรือร้านกาแฟ, `192.168.20.0/24`): `admin-debian` (Debian 13.7), `staff-win10` (Windows 10) และ `client-mint` (Linux Mint 22.3)
- **ฝั่ง Cloud**: Lab 1 เป็นเซิร์ฟเวอร์ Linux หนึ่งเครื่องที่รัน Docker Compose Lab 2 เป็น VPC ที่มี ALB, WireGuard gateway, โหนด API และ portal แบบ ECS และโหนด Postgres แบบ RDS
- **โซน**: `target-admin` (`10.99.0.10`), `target-staff` (`10.20.0.10`) และ `target-client` (`10.30.0.10`) อยู่หลัง `vpc-router`

เราเตอร์ (`isp-a-router`, `isp-b-router`, `vpc-router` และ `aws-igw` ของ Lab 2) รันด้วย **MikroTik CHR** (RouterOS 7) แต่ละตัวตั้งค่าจากไฟล์ `.rsc` ที่เก็บไว้ใน `deploy/gns3/mikrotik/`

แต่ละบทบาทมีเดสก์ท็อปหนึ่งเครื่องต่อระบบปฏิบัติการ และอยู่คนละ ISP:

| บทบาท | เดสก์ท็อป Windows | เดสก์ท็อป Linux |
|---|---|---|
| ADMIN | `admin-win11` (ISP-A) | `admin-debian` (ISP-B) |
| STAFF | `staff-win10` (ISP-B) | `staff-lubuntu` (ISP-A) |
| CLIENT | `client-win11` (ISP-A) | `client-mint` (ISP-B) |

เราเตอร์ ISP แปลงชื่อ `vpn.mango.lab`, `admin.internal.mango.lab`, `staff.internal.mango.lab` และ `client.internal.mango.lab` เป็นที่อยู่ที่ระบุไว้ในเอกสารอ้างอิง

## 3. สิ่งที่ต้องมีก่อนเริ่ม

- เครื่อง Host ที่เป็น Linux พร้อม GNS3 Server และ GUI, Docker, QEMU/KVM, `xorriso`, `qemu-img`, `ssh-keygen`, `openssl` และ `rsync`
- Template ที่มาพร้อม GNS3 ได้แก่ `Cloud`, `Ethernet switch` และ `NAT`
- ไฟล์ cloud image ของ Ubuntu 24.04 ที่ `~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2`
- Template QEMU ของ **MikroTik CHR** ใน GNS3 (`mikrotik-chr-*.qcow2` มี adapter แบบ `virtio-net-pci` 4 ตัว) สคริปต์จัดเตรียมจะค้นหาด้วยชื่อที่มี `mikrotik` หรือ `chr` หากค้นหาไม่ได้ให้ส่ง `--mikrotik-template`
- Template QEMU ของเดสก์ท็อปหกแบบใน GNS3 ได้แก่ Windows 11 (`tiny11-lite`), Windows 10 (`Windows 10 Edu/Pro`), Debian 13.7 Desktop, Lubuntu 26.04 Desktop และ Linux Mint 22.3 Cinnamon สคริปต์จัดเตรียมจะค้นหาด้วยชื่อ หากค้นหาไม่ได้ให้ใช้แฟล็กแทนที่ที่ตรงกัน
- สิทธิ์ root บน Host สำหรับ `host-pseudo-isp.sh`

## 4. ลำดับการ Build

รันคำสั่งเหล่านี้จากรากของ repository ตามลำดับ:

1. **Build image** `./deploy/gns3/build-images.sh` จะ build image แท็ก `:local` ทั้งแปดตัว และ build lab assets หากยังไม่มี
2. **Build lab assets** `./deploy/gns3/build-lab-assets.sh` สร้าง root CA ของ lab, ใบรับรอง `vpn.mango.lab` และชุด `lab-setup/` ที่มีไฟล์ agent และสคริปต์ bootstrap
3. **Build seed ของ cloud** `./deploy/gns3/build-control-seed.sh` สร้าง seed ISO ของ cloud VM, ดิสก์ของ lab และ SSH key ที่ `sync-lab.sh` ใช้
4. **เปิด pseudo-ISP** `sudo ./deploy/gns3/host-pseudo-isp.sh up` แล้วตามด้วย `sudo ./deploy/gns3/host-pseudo-isp.sh status` คำสั่งนี้ให้ Host มีที่อยู่ `203.0.113.1/24` บน `virbr-gns3`, สร้าง TAP `mango-inet0` และตั้ง NAT ให้ lab
5. **จัดเตรียมโปรเจกต์ GNS3** สำหรับ Lab 1:

   ```bash
   python3 deploy/gns3/provision-gns3-lab.py --lab b1 --recreate --start-core --start-clients
   ./deploy/gns3/sync-lab.sh b1
   ```

   สำหรับ Lab 2 ให้ใช้ `--lab b2` และ `./deploy/gns3/sync-lab.sh b2` โหนด `ecs-api` ของ Lab 2 จะ seed ตัวเองตอนบูต จึงไม่มีขั้น seed ใน `sync-lab.sh b2`

   หากการค้นหา template อัตโนมัติเลือกผิด ให้ส่งแฟล็กแทนที่ของ template นั้น เช่น `--lubuntu-template "Lubuntu 26.04 Desktop"` แฟล็กที่มีคือ `--win11-template`, `--win10-template`, `--debian-template`, `--lubuntu-template` และ `--mint-template` หากการค้นหา template CHR เลือกผิด ให้ใช้ `--mikrotik-template` ร่วมกับแฟล็กเหล่านี้

   สคริปต์จัดเตรียมยังตั้งค่าเราเตอร์ MikroTik CHR ผ่าน telnet console ของ GNS3 ของแต่ละเราเตอร์ ในการบูตครั้งแรกจะทำขั้นตอน license และตั้งรหัสผ่านให้เสร็จ โดยใช้ `mikrotik_admin_password` จาก `deploy/gns3/.local/lab-secrets.json` จากนั้นส่งไฟล์ `.rsc` ของแต่ละเราเตอร์ ตรวจชื่อและที่อยู่ และปิดบริการ IP ที่ไม่ได้ใช้ หากไม่ได้ส่งทั้ง `--start-core` และ `--start-clients` สคริปต์จะหยุดเราเตอร์และปิดโปรเจกต์หลังจากนั้น เพื่อให้คอนฟิกที่บันทึกไว้พร้อมสำหรับการเริ่มครั้งถัดไปใน GUI หากต้องการใช้ไฟล์ `.rsc` ใหม่กับ lab ที่มีอยู่ ให้รัน `python3 deploy/gns3/provision-gns3-lab.py --lab <b1|b2> --configure-routers`

   หากต้องการกำหนดรหัสผ่านเอง ให้ส่ง `--admin-password <ค่า>` (อย่างน้อย 12 ตัวอักษร หรือตั้ง `SEED_ADMIN_PASSWORD`) และ `--mikrotik-password <ค่า>` (หรือตั้ง `MIKROTIK_ADMIN_PASSWORD`) ค่าเหล่านี้จะแทนที่รหัสผ่านที่สร้างอัตโนมัติซึ่งเก็บไว้ใน `deploy/gns3/.local/lab-secrets.json` และคงอยู่ข้ามการรันแต่ละครั้ง หากเราเตอร์ยังใช้รหัสผ่านเดิม สคริปต์จะเปลี่ยนเป็นรหัสผ่านใหม่ให้

6. **เริ่มโหนด** `--start-core` เริ่มเราเตอร์และโหนด cloud ส่วน `--start-clients` เริ่มเดสก์ท็อปทั้งหกเครื่อง

เมื่อจัดเตรียมครั้งแรก สคริปต์จะรายงาน `18 nodes, 17 links` สำหรับ Lab 1 และ `25 nodes, 24 links` สำหรับ Lab 2 สคริปต์ยังแสดงชื่อผู้ใช้ admin ที่ seed ไว้ รหัสผ่านอยู่ใน `deploy/gns3/.local/lab-secrets.json`

**จุดตรวจสอบ:** ลิงก์ใน GNS3 เป็นสีเขียว และ `host-pseudo-isp.sh status` รายงาน `ping 203.0.113.10: ok` เมื่อ lab ทำงานแล้ว

## 5. Bootstrap เดสก์ท็อปไคลเอนต์

บนเดสก์ท็อปแต่ละเครื่อง ให้รันคำสั่งที่ตรงกับระบบปฏิบัติการ

> **ไลเซนส์ MikroTik CHR Free:** CHR Free แบบไม่มีไลเซนส์จำกัดแต่ละ interface ของเราเตอร์ไว้ที่ 1 Mbps ซึ่งเพียงพอสำหรับทุกการทดสอบ PoC ในบทนี้ แต่การดาวน์โหลด agent (ประมาณ 10 MB) ใช้เวลาประมาณหนึ่งนาทีที่ความเร็วนี้

**เดสก์ท็อป Windows** (`admin-win11`, `staff-win10`, `client-win11`) เปิด **PowerShell ในฐานะ Administrator** แล้วรัน:

```powershell
irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 | iex
```

**เดสก์ท็อป Linux** (`admin-debian`, `staff-lubuntu`, `client-mint`) เปิด Terminal แล้วรัน:

```bash
curl -fsSL http://vpn.mango.lab/lab-setup/setup-linux.sh | bash
```

สคริปต์ของ Linux จะติดตั้งแพ็กเกจที่ยังไม่มี (`wireguard-tools`, `openresolv`, `libnss3-tools` และ `openssl`) บนดิสโทรแบบ apt จากนั้นติดตั้ง CA ของ lab ลงในที่เก็บ trust ของระบบและเบราว์เซอร์ ดาวน์โหลด `/usr/local/bin/mango-agent`, แสดง `AGENT_PAIRING_TOKEN` และเริ่ม agent ด้วย `sudo` เพื่อให้ `wg-quick` ทำงานในสิทธิ์ root ส่วนสคริปต์ของ Windows จะติดตั้ง CA ของ lab, ดาวน์โหลด agent และรัน agent ทั้งสองสคริปต์แสดง `AGENT_PAIRING_TOKEN` เก็บ token นี้ไว้ ทั้งฟลว์ Connect ใน portal และ agent ใช้ token นี้ token ที่ผิดหรือหมดอายุจะได้ `401` ขั้นตอนทั้งหมดอยู่ใน[เอกสารอ้างอิง](../../../deploy/gns3/README.md#bootstrap-the-client-desktops)

หากเบราว์เซอร์เปิด `http://vpn.mango.lab/lab-setup/` ไม่ได้ ให้ตรวจสอบการแปลงชื่อ DNS บน ISP router ของเดสก์ท็อป และตรวจสอบว่าคอนเทนเนอร์ Caddy ฝั่ง cloud ทำงานอยู่

## 6. ตรวจสอบ lab

### ขั้นที่ 1: การแยกตัวก่อนเชื่อมต่อ

ก่อนเชื่อมต่อ agent ใดๆ โซนเป้าหมายต้องเข้าถึงไม่ได้ จาก `client-win11` ใน PowerShell:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

จาก `client-mint` ใน Terminal ให้ใช้ bash แทน:

```bash
for ip in 10.99.0.10 10.20.0.10 10.30.0.10; do timeout 3 bash -c "</dev/tcp/$ip/80" && echo "$ip reachable" || echo "$ip unreachable"; done
```

**สิ่งที่ควรเห็น:** `TcpTestSucceeded : False` ทั้งสามรายการบน Windows และ `unreachable` ทั้งสามรายการบน Linux

### ขั้นที่ 2: เชื่อมต่อจากเดสก์ท็อปหกเครื่อง

ล็อกอินเข้า portal จากเดสก์ท็อปทั้งหกเครื่อง แล้วเชื่อมต่อแต่ละเครื่องผ่าน agent เพื่อให้แต่ละบทบาทมีบัญชีล็อกอินทั้งบน Windows และ Linux ให้สร้างบัญชีที่สองสำหรับแต่ละบทบาทในคอนโซลผู้ดูแล หรือล็อกอินเดสก์ท็อปทั้งสองเครื่องของบทบาทเดียวกันด้วยบัญชีเดียวกัน จากนั้นตรวจ handshake ของ gateway บน VM ที่รันมันอยู่ Lab 1 ใช้ `docker exec mango-b1-vpn-gateway wg show` บน `cloud-ec2-server` ส่วน Lab 2 ใช้ `sudo docker exec mango-b2-vpn-gateway wg show` บน `ec2-wg-gateway`

**สิ่งที่ควรเห็น:** เดสก์ท็อปแต่ละเครื่องมี peer ใน `wg show` พร้อม handshake ล่าสุด เดสก์ท็อป Windows เปิดอุโมงค์ด้วย `wireguard.exe` (`windows-x64`) ส่วนเดสก์ท็อป Linux เปิดด้วย `wg-quick` (`linux-x64`)

### ขั้นที่ 3: จุดเชื่อมต่อจากหลาย ISP

ไคลเอนต์ที่อยู่หลัง ISP ทั้งสองฝั่งเข้าถึง gateway ตัวเดียวกัน บน Host:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

**สิ่งที่ควรเห็น:** ทราฟฟิก handshake จาก `203.0.113.21` (ไคลเอนต์ ISP-A) และ `203.0.113.22` (ไคลเอนต์ ISP-B) ไปยังจุดเชื่อมต่อของ gateway ใน `wg show` peer ที่อยู่หลัง ISP-A จะแสดง endpoint เป็น `203.0.113.21:<port>` และ peer ที่อยู่หลัง ISP-B จะแสดง `203.0.113.22:<port>`

### ขั้นที่ 4: RBAC ผ่านอุโมงค์

นโยบายที่ seed ไว้ให้ผลลัพธ์ดังนี้ ผลลัพธ์ขึ้นกับบทบาท ไม่ใช่ระบบปฏิบัติการ ดังนั้นเดสก์ท็อป Windows และ Linux ของบทบาทเดียวกันต้องให้ผลตรงกัน:

| เดสก์ท็อป (บทบาท, ระบบปฏิบัติการ) | `10.99.0.10` (โซน admin) | `10.20.0.10` (โซน staff) | `10.30.0.10` (โซน client) |
|---|---|---|---|
| `admin-win11` (ADMIN, Windows) | อนุญาต | อนุญาต | อนุญาต |
| `admin-debian` (ADMIN, Linux) | อนุญาต | อนุญาต | อนุญาต |
| `staff-win10` (STAFF, Windows) | ปฏิเสธ | อนุญาตทั้ง HTTP และ HTTPS | อนุญาตทั้ง HTTP และ HTTPS |
| `staff-lubuntu` (STAFF, Linux) | ปฏิเสธ | อนุญาตทั้ง HTTP และ HTTPS | อนุญาตทั้ง HTTP และ HTTPS |
| `client-win11` (CLIENT, Windows) | ปฏิเสธ | ปฏิเสธ | อนุญาตทั้ง HTTP และ HTTPS |
| `client-mint` (CLIENT, Linux) | ปฏิเสธ | ปฏิเสธ | อนุญาตทั้ง HTTP และ HTTPS |

เปิด `http://10.99.0.10/`, `http://10.20.0.10/` และ `http://10.30.0.10/` ในเบราว์เซอร์บนเดสก์ท็อปแต่ละเครื่อง แต่ละหน้าแสดงชื่อโซนของตน endpoint สุขภาพคือ `http://<target>/health.json`

### ขั้นที่ 5: กฎ nftables ของ gateway

```bash
sudo docker exec mango-b2-vpn-gateway nft list table inet mango_vpn   # Lab 2
docker exec mango-b1-vpn-gateway nft list table inet mango_vpn       # Lab 1
```

**สิ่งที่ควรเห็น:** ตาราง `inet mango_vpn` ที่มีกฎ forward ตรงกับเมทริกซ์ด้านบน

## 7. สลับ lab และรื้อถอน

หากต้องการสลับจาก Lab 1 ไป Lab 2 ให้หยุดโปรเจกต์ที่กำลังทำงานใน GNS3 GUI จากนั้นจัดเตรียม Lab 2 ด้วย `--lab b2 --recreate --start-core --start-clients` แล้วรัน `./deploy/gns3/sync-lab.sh b2` ทำงานได้ครั้งละหนึ่ง lab เพราะทั้งสอง lab ใช้โหนด ISP และ host bridge ร่วมกัน

การรื้อถอน:

1. หยุดโปรเจกต์ GNS3
2. ถอด pseudo-ISP: `sudo ./deploy/gns3/host-pseudo-isp.sh down`

Secret และ key ที่สร้างไว้ยังอยู่ใน `deploy/gns3/.local/` ลบโฟลเดอร์นั้นเมื่อคุณไม่ต้องการ lab แล้ว เพราะมี key ของ CA ของ lab, รหัสผ่าน admin ที่ seed ไว้, รหัสผ่าน MikroTik admin (`mikrotik_admin_password`) และ WireGuard key

สำหรับตารางแก้ไขปัญหาและขั้นตอนการปิดระบบแบบเต็ม ดู[บทที่ 05](05-troubleshooting-and-reference.md#track-b-gns3)

---

← ก่อนหน้า: [Track A: รันในเครื่อง (Local Dev)](01-track-a-local-dev.md) | 📚 [สารบัญคู่มือ](../../../TUTORIAL.th.md) | ถัดไป: [Track C: การ Deploy บน Cloud](03-track-c-cloud-deployment.md) →
