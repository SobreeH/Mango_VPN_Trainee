> 🌐 **Language / ภาษา**: [🇬🇧 English](../02-track-b-gns3-mock-cloud.md) | **🇹🇭 ภาษาไทย**

← ก่อนหน้า: [Track A: รันในเครื่อง (Local Dev)](01-track-a-local-dev.md) | 📚 [สารบัญคู่มือ](../../../TUTORIAL.th.md) | ถัดไป: [Track C: การ Deploy บน Cloud](03-track-c-cloud-deployment.md) →

# 🌩️ Track B: ห้องปฏิบัติการ GNS3 Mock Cloud

Track B รันเส้นทางการเข้าถึงระยะไกลของ MANGO VPN บนห้องปฏิบัติการ GNS3 ที่จำลอง ISP สองราย มี Windows Client VM **สามเครื่องเท่านั้น** (`admin-win11`, `client-win11`, `staff-win10`) และ Cloud ส่วนประกอบจริงทำงานในจุดที่สำคัญ ได้แก่ อุโมงค์ WireGuard จริงและนโยบายบทบาทด้วย nftables ห้องปฏิบัติการนี้เป็นต้นแบบแบบกะทัดรัด ไม่มีตัวจำลองไฟร์วอลล์ของผู้ผลิต และไม่มี Stack สำหรับมอนิเตอร์ ผู้ใช้ทุกบทบาทติดตั้ง Agent ด้วย Windows installer จาก Portal แล้วจับคู่ด้วยคลิกเดียว

เอกสารอ้างอิงฉบับเต็ม รวมทุกที่อยู่ IP, แฟล็กของสคริปต์ และชื่อคอนเทนเนอร์ อยู่ที่ [`deploy/gns3/README.md`](../../../deploy/gns3/README.md) บทนี้อธิบายว่า lab พิสูจน์อะไรบ้าง และเดินตามลำดับการทำงาน

## 1. Lab พิสูจน์อะไร

| สิ่งที่ยืนยัน | วิธีตรวจสอบ |
|---|---|
| ก่อนมีอุโมงค์ เดสก์ท็อปของไคลเอนต์เข้าถึงโซนส่วนตัวไม่ได้ | ขั้นที่ 6 การแยกตัวก่อนเชื่อมต่อ |
| Windows clients ที่อยู่หลัง ISP ทั้งสองฝั่งเชื่อมต่อผ่าน Agent ที่ติดตั้งจาก Portal และได้อุโมงค์ WireGuard จริง | ขั้นที่ 6 เชื่อมต่อจาก Windows Client VM สามเครื่อง |
| Gateway บังคับใช้นโยบายบทบาทด้วย nftables ทำให้แต่ละบทบาทเข้าถึงได้เฉพาะโซนของตน | ขั้นที่ 6 เมทริกซ์ RBAC |
| ระบบควบคุมทำงานได้ในสองรูปแบบ คือเซิร์ฟเวอร์ Linux เครื่องเดียว (Lab 1) และ VPC แบบ AWS (Lab 2) | รันทั้งสอง lab |

## 2. ภาพรวมโทโพโลยี

```
            ISP จำลอง 203.0.113.0/24 (host bridge virbr-gns3, 203.0.113.1)
           ┌───────────────────────┬────────────────────────┐
     isp-a-router               isp-b-router        cloud (Lab 1 หรือ Lab 2)
     WAN 203.0.113.21           WAN 203.0.113.22     จุดเชื่อม VPN 203.0.113.10 / .20
     LAN 192.168.10.0/24        LAN 192.168.20.0/24
      admin-win11
      client-win11               staff-win10
```

- **ISP-A** (บ้านหรือออฟฟิศ, `192.168.10.0/24`): `admin-win11` (Windows 11) และ `client-win11` (Windows 11)
- **ISP-B** (ทำงานระยะไกลหรือร้านกาแฟ, `192.168.20.0/24`): `staff-win10` (Windows 10)
- **ฝั่ง Cloud**: Lab 1 เป็นเซิร์ฟเวอร์ Linux หนึ่งเครื่องที่รัน Docker Compose Lab 2 เป็น VPC ที่มี ALB, WireGuard gateway, โหนด API และ portal แบบ ECS และโหนด Postgres แบบ RDS
- **โซน**: `target-admin` (`10.99.0.10`), `target-staff` (`10.20.0.10`) และ `target-client` (`10.30.0.10`) อยู่หลัง `vpc-router`

เราเตอร์ (`isp-a-router`, `isp-b-router`, `vpc-router` และ `aws-igw` ของ Lab 2) รันด้วย **MikroTik CHR** (RouterOS 7) แต่ละตัวตั้งค่าจากไฟล์ `.rsc` ที่เก็บไว้ใน `deploy/gns3/mikrotik/`

มี Windows Client VM เพียงสามเครื่องตามบทบาทและ ISP ดังนี้:

| บทบาท | Windows Client VM |
|---|---|
| ADMIN | `admin-win11` (ISP-A) |
| STAFF | `staff-win10` (ISP-B) |
| CLIENT | `client-win11` (ISP-A) |

เราเตอร์ ISP แปลงชื่อ `vpn.mango.lab`, `admin.internal.mango.lab`, `staff.internal.mango.lab` และ `client.internal.mango.lab` เป็นที่อยู่ที่ระบุไว้ในเอกสารอ้างอิง

## 3. สิ่งที่ต้องมีก่อนเริ่ม

- เครื่อง Host ที่เป็น Linux พร้อม GNS3 Server และ GUI, Docker, QEMU/KVM, `xorriso`, `qemu-img`, `ssh-keygen`, `openssl` และ `rsync`
- Template ที่มาพร้อม GNS3 ได้แก่ `Cloud`, `Ethernet switch` และ `NAT`
- ไฟล์ cloud image ของ Ubuntu 24.04 ที่ `~/GNS3/images/QEMU/ubuntu-24.04-cloudimg-amd64.qcow2`
- Template QEMU ของ **MikroTik CHR** ใน GNS3 (`mikrotik-chr-*.qcow2` มี adapter แบบ `virtio-net-pci` 4 ตัว) สคริปต์จัดเตรียมจะค้นหาด้วยชื่อที่มี `mikrotik` หรือ `chr` หากค้นหาไม่ได้ให้ส่ง `--mikrotik-template`
- Template QEMU ของ Windows Client VM สองแบบใน GNS3 ได้แก่ Windows 11 (`tiny11-lite`) และ Windows 10 (`Windows 10 Edu/Pro`) สคริปต์จัดเตรียมจะค้นหาด้วยชื่อ หากค้นหาไม่ได้ให้ใช้ `--win11-template` หรือ `--win10-template` แทนที่
- สิทธิ์ root บน Host สำหรับ `host-pseudo-isp.sh`

## 4. ลำดับการ Build

รันคำสั่งเหล่านี้จากรากของ repository ตามลำดับ:

1. **Build image** `./deploy/gns3/build-images.sh` จะ build image แท็ก `:local` ที่จำเป็น และ build lab assets หากยังไม่มี
2. **Build lab assets** `./deploy/gns3/build-lab-assets.sh` สร้าง root CA ของ lab, ใบรับรอง `vpn.mango.lab` และชุด `lab-setup/` ที่มีไฟล์ agent และสคริปต์ bootstrap
3. **Build seed ของ cloud** `./deploy/gns3/build-control-seed.sh` สร้าง seed ISO ของ cloud VM, ดิสก์ของ lab และ SSH key ที่ `sync-lab.sh` ใช้
4. **เปิด pseudo-ISP** `sudo ./deploy/gns3/host-pseudo-isp.sh up` แล้วตามด้วย `sudo ./deploy/gns3/host-pseudo-isp.sh status` คำสั่งนี้ให้ Host มีที่อยู่ `203.0.113.1/24` บน `virbr-gns3`, สร้าง TAP `mango-inet0` และตั้ง NAT ให้ lab
5. **จัดเตรียมโปรเจกต์ GNS3** สำหรับ Lab 1:

   ```bash
   python3 deploy/gns3/provision-gns3-lab.py --lab b1 --recreate --start-core --start-clients
   ./deploy/gns3/sync-lab.sh b1
   ```

   สำหรับ Lab 2 ให้ใช้ `--lab b2` และ `./deploy/gns3/sync-lab.sh b2` โหนด `ecs-api` ของ Lab 2 จะ seed ตัวเองตอนบูต จึงไม่มีขั้น seed ใน `sync-lab.sh b2`

   หากการค้นหา template อัตโนมัติเลือกผิด ให้ส่ง `--win11-template` หรือ `--win10-template` พร้อมชื่อ template ที่ต้องการ หากการค้นหา template CHR เลือกผิด ให้ใช้ `--mikrotik-template`

   สคริปต์จัดเตรียมยังตั้งค่าเราเตอร์ MikroTik CHR ผ่าน telnet console ของ GNS3 ของแต่ละเราเตอร์ ในการบูตครั้งแรกจะทำขั้นตอน license และตั้งรหัสผ่านให้เสร็จ โดยใช้ `mikrotik_admin_password` จาก `deploy/gns3/.local/lab-secrets.json` จากนั้นส่งไฟล์ `.rsc` ของแต่ละเราเตอร์ ตรวจชื่อและที่อยู่ และปิดบริการ IP ที่ไม่ได้ใช้ หากไม่ได้ส่งทั้ง `--start-core` และ `--start-clients` สคริปต์จะหยุดเราเตอร์และปิดโปรเจกต์หลังจากนั้น เพื่อให้คอนฟิกที่บันทึกไว้พร้อมสำหรับการเริ่มครั้งถัดไปใน GUI หากต้องการใช้ไฟล์ `.rsc` ใหม่กับ lab ที่มีอยู่ ให้รัน `python3 deploy/gns3/provision-gns3-lab.py --lab <b1|b2> --configure-routers`

   หากต้องการกำหนดรหัสผ่านเอง ให้ส่ง `--admin-password <ค่า>` (อย่างน้อย 12 ตัวอักษร หรือตั้ง `SEED_ADMIN_PASSWORD`) และ `--mikrotik-password <ค่า>` (หรือตั้ง `MIKROTIK_ADMIN_PASSWORD`) ค่าเหล่านี้จะแทนที่รหัสผ่านที่สร้างอัตโนมัติซึ่งเก็บไว้ใน `deploy/gns3/.local/lab-secrets.json` และคงอยู่ข้ามการรันแต่ละครั้ง หากเราเตอร์ยังใช้รหัสผ่านเดิม สคริปต์จะเปลี่ยนเป็นรหัสผ่านใหม่ให้

6. **เริ่มโหนด** `--start-core` เริ่มเราเตอร์และโหนด cloud ส่วน `--start-clients` เริ่ม Windows Client VM ทั้งสามเครื่อง

เมื่อจัดเตรียมครั้งแรก สคริปต์จะแสดงจำนวนโหนดและลิงก์ของ lab ที่สร้าง พร้อมชื่อผู้ใช้ admin ที่ seed ไว้ รหัสผ่านอยู่ใน `deploy/gns3/.local/lab-secrets.json`

**จุดตรวจสอบ:** ลิงก์ใน GNS3 เป็นสีเขียว และ `host-pseudo-isp.sh status` รายงาน `ping 203.0.113.10: ok` เมื่อ lab ทำงานแล้ว

## 5. เตรียม Windows clients, CA และติดตั้ง Agent

ทำตามขั้นตอนนี้บน Windows Client VM ทั้งสามเครื่อง (`admin-win11`, `client-win11`, `staff-win10`) เพื่อให้ Windows เชื่อถือใบรับรอง TLS ของ lab ก่อนเปิด Portal

> **ไลเซนส์ MikroTik CHR Free:** CHR Free แบบไม่มีไลเซนส์จำกัดแต่ละ interface ของเราเตอร์ไว้ที่ 1 Mbps ซึ่งเพียงพอสำหรับทุกการทดสอบ PoC ในบทนี้ แต่การดาวน์โหลด agent (ประมาณ 10 MB) ใช้เวลาประมาณหนึ่งนาทีที่ความเร็วนี้

เปิด **PowerShell ในฐานะ Administrator** แล้วดาวน์โหลดและรันสคริปต์เตรียมเครื่อง:

```powershell
irm http://vpn.mango.lab/lab-setup/setup-windows.ps1 -OutFile setup-windows.ps1
Set-ExecutionPolicy -Scope Process Bypass
.\setup-windows.ps1
```

สคริปต์จะติดตั้ง Lab Root CA ใน Windows trust store; จากนั้นเปิด `https://vpn.mango.lab`, ล็อกอินด้วยบทบาทของเครื่อง แล้วไปที่ **Help** เพื่อดาวน์โหลด Agent installer หรือใช้ลิงก์ `/downloads/<ชื่อไฟล์>.exe` ที่เผยแพร่บน Portal ติดตั้งไฟล์ `.exe` ให้เสร็จ แล้วกลับไปที่ Portal และคลิก **Pair Agent (One Click)** (ภาษาไทย **จับคู่ Agent อัตโนมัติ**) ไม่ต้องคัดลอก pairing token ด้วยตนเอง

หาก PowerShell หรือเบราว์เซอร์เปิด `vpn.mango.lab` ไม่ได้ ให้ตรวจสอบการแปลงชื่อ DNS บน ISP router ของ VM และตรวจสอบว่า Caddy ฝั่ง cloud ทำงานอยู่ หลังเพิ่ม/เปลี่ยน Agent installer ให้ยืนยันว่าไฟล์อยู่ใน `/downloads/` และ URL ที่ลงทะเบียนใน **Agent Versions** ชี้ไปยังไฟล์นั้น

## 6. ตรวจสอบ lab

### ขั้นที่ 1: การแยกตัวก่อนเชื่อมต่อ

ก่อนเชื่อมต่อ Agent โซนเป้าหมายต้องเข้าถึงไม่ได้ จาก `client-win11` ใน PowerShell:

```powershell
Test-NetConnection 10.99.0.10 -Port 80
Test-NetConnection 10.20.0.10 -Port 80
Test-NetConnection 10.30.0.10 -Port 80
```

**สิ่งที่ควรเห็น:** `TcpTestSucceeded : False` ทั้งสามรายการ

### ขั้นที่ 2: เชื่อมต่อจาก Windows Client VM ทั้งสามเครื่อง

ล็อกอินเข้า Portal จาก VM ทั้งสามเครื่องตามบทบาทที่ seed ไว้ ติดตั้ง Agent จากไฟล์ `.exe` ใน `/downloads/` หากยังไม่ได้ติดตั้ง แล้วคลิก **Pair Agent (One Click)** และ **Connect VPN** จากนั้นตรวจ handshake ของ Gateway บน VM ที่รันมันอยู่ Lab 1 ใช้ `docker exec mango-b1-vpn-gateway wg show` บน `cloud-ec2-server` ส่วน Lab 2 ใช้ `sudo docker exec mango-b2-vpn-gateway wg show` บน `ec2-wg-gateway`

**สิ่งที่ควรเห็น:** Windows Client VM ทั้งสามเครื่องมี peer ใน `wg show` พร้อม handshake ล่าสุด และ Agent แสดงอุโมงค์ที่ทำงานด้วย WireGuard for Windows (`windows-x64`)

### ขั้นที่ 3: จุดเชื่อมต่อจากหลาย ISP

ไคลเอนต์ที่อยู่หลัง ISP ทั้งสองฝั่งเข้าถึง gateway ตัวเดียวกัน บน Host:

```bash
sudo tcpdump -ni virbr-gns3 udp port 51820
```

**สิ่งที่ควรเห็น:** ทราฟฟิก handshake จากฝั่ง ISP-A และ ISP-B ไปยังจุดเชื่อมต่อของ Gateway ใน `wg show` โดย `admin-win11`/`client-win11` อยู่หลัง ISP-A และ `staff-win10` อยู่หลัง ISP-B; endpoint ของ peer สะท้อน public address ที่ ISP จำลองใช้

### ขั้นที่ 4: RBAC ผ่านอุโมงค์

นโยบายที่ seed ไว้ให้ผลลัพธ์ดังนี้ ผลลัพธ์ขึ้นกับบทบาทของผู้ใช้:

| Windows Client VM (บทบาท) | `10.99.0.10` (โซน admin) | `10.20.0.10` (โซน staff) | `10.30.0.10` (โซน client) |
|---|---|---|---|
| `admin-win11` (ADMIN) | อนุญาต | อนุญาต | อนุญาต |
| `staff-win10` (STAFF) | ปฏิเสธ | อนุญาตทั้ง HTTP และ HTTPS | อนุญาตทั้ง HTTP และ HTTPS |
| `client-win11` (CLIENT) | ปฏิเสธ | ปฏิเสธ | อนุญาตทั้ง HTTP และ HTTPS |

เปิด `http://10.99.0.10/`, `http://10.20.0.10/` และ `http://10.30.0.10/` ในเบราว์เซอร์บนเดสก์ท็อปแต่ละเครื่อง แต่ละหน้าแสดงชื่อโซนของตน endpoint สุขภาพคือ `http://<target>/health.json`

### ขั้นที่ 5: กฎ nftables ของ gateway

```bash
sudo docker exec mango-b2-vpn-gateway nft list table inet mango_vpn   # Lab 2
docker exec mango-b1-vpn-gateway nft list table inet mango_vpn       # Lab 1
```

**สิ่งที่ควรเห็น:** ตาราง `inet mango_vpn` ที่มีกฎ forward ตรงกับเมทริกซ์ด้านบน

## 7. สลับ lab และรื้อถอน

### Internet egress, NAT และ DNS ของ WireGuard

- `sudo ./deploy/gns3/host-pseudo-isp.sh up` ตั้ง `203.0.113.1/24` บน `virbr-gns3` และ NAT เครือข่าย pseudo-ISP (`203.0.113.0/24`) ออกผ่าน default interface ของ Host; ใช้ `status` ตรวจและ `down` เมื่อต้องการถอด
- การเปิด/ปิด/ตรวจ egress ขาออกจาก Cloud/VPC ของแต่ละ Lab ใช้ `./deploy/gns3/vpc-internet.sh <b1|b2> <on|off|status>` (เช่น `./deploy/gns3/vpc-internet.sh b2 status`) โหนดที่ต้องดาวน์โหลด package ต้องมี egress เปิดอยู่
- Lab B2 กำหนด `WG_DNS=""` โดยตั้งใจ จึงปล่อยค่าว่างไว้ ไม่เติม DNS สาธารณะให้ client ผ่าน WireGuard

> NAT ของ pseudo-ISP บน Host และสวิตช์ egress ของ Cloud/VPC เป็นคนละส่วนกัน หากการทดสอบต้องใช้อินเทอร์เน็ต ให้ตรวจทั้งสองเส้นทางและปิด egress หลังทดสอบเมื่อไม่ต้องใช้อีก

หากต้องการสลับจาก Lab 1 ไป Lab 2 ให้หยุดโปรเจกต์ที่กำลังทำงานใน GNS3 GUI จากนั้นจัดเตรียม Lab 2 ด้วย `--lab b2 --recreate --start-core --start-clients` แล้วรัน `./deploy/gns3/sync-lab.sh b2` ทำงานได้ครั้งละหนึ่ง lab เพราะทั้งสอง lab ใช้โหนด ISP และ host bridge ร่วมกัน

การรื้อถอน:

1. หยุดโปรเจกต์ GNS3
2. ถอด pseudo-ISP: `sudo ./deploy/gns3/host-pseudo-isp.sh down`

Secret และ key ที่สร้างไว้ยังอยู่ใน `deploy/gns3/.local/` ลบโฟลเดอร์นั้นเมื่อคุณไม่ต้องการ lab แล้ว เพราะมี key ของ CA ของ lab, รหัสผ่าน admin ที่ seed ไว้, รหัสผ่าน MikroTik admin (`mikrotik_admin_password`) และ WireGuard key

สำหรับตารางแก้ไขปัญหาและขั้นตอนการปิดระบบแบบเต็ม ดู[บทที่ 05](05-troubleshooting-and-reference.md#track-b-gns3)

---

← ก่อนหน้า: [Track A: รันในเครื่อง (Local Dev)](01-track-a-local-dev.md) | 📚 [สารบัญคู่มือ](../../../TUTORIAL.th.md) | ถัดไป: [Track C: การ Deploy บน Cloud](03-track-c-cloud-deployment.md) →
