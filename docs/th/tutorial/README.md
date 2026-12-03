> 🌐 **Language / ภาษา**: [🇬🇧 English (`docs/en/tutorial/README.md`)](../../en/tutorial/README.md) | **🇹🇭 ภาษาไทย (`docs/th/tutorial/README.md`)**

# MANGO VPN v2: คู่มือสำหรับผู้เริ่มต้น (สารบัญ)

ยินดีต้อนรับ! คู่มือนี้จะพาคุณจากการดาวน์โหลดโปรเจกต์ไปจนถึงการตั้งค่า MANGO VPN v2 ที่ใช้งานได้บน **Windows (PowerShell)** หรือ **Linux (Bash)** แบ่งเนื้อหาเป็นบทสั้นๆ เพื่อให้คุณอ่านเฉพาะส่วนที่ต้องใช้ เริ่มจากบทที่ 00 แล้วทำตาม Track ที่คุณเลือก

> **หมายเหตุด้านความปลอดภัย:** นี่คือการตั้งค่าสำหรับการพัฒนาและการสาธิตในเครื่องเท่านั้น ไม่ใช่การนำขึ้นใช้งานจริง (Production) โปรดเก็บไฟล์ `.env` ไว้เป็นความลับ และอย่านำค่า Secret ที่สร้างขึ้นไปใช้ที่อื่น

## เลือก Track ไหนดี?

| Track | เลือกตัวนี้ถ้า… | สิ่งที่พิสูจน์ได้ | สิ่งที่ต้องเตรียม |
|---|---|---|---|
| **Track A: พัฒนาในเครื่องแบบไม่ใช้ Docker** ([บทที่ 01](01-track-a-local-dev.md)) | คุณกำลังเรียนรู้พอร์ทัลและ Admin CRUD หรือยังไม่ต้องการตั้งค่าอุโมงค์จริง | การล็อกอินด้วย TOTP, API, Admin CRUD, คำขอ Peer และนโยบายไปยัง Gateway และหน้า UI ของ Agent จำลอง Mock daemon และ Mock agent **ไม่** เปิดอุโมงค์ WireGuard จริงหรือบังคับใช้ `nftables` | Node.js, Git และแอปยืนยันตัวตน **ไม่ต้องใช้ Docker** ใช้ได้ทั้ง Windows และ Linux |
| **Track B: ห้องแล็บ GNS3 จำลองคลาวด์** ([บทที่ 02](02-track-b-gns3-mock-cloud.md)) | คุณต้องการพิสูจน์ระบบบน cloud VM เดียวที่รัน Docker Compose หลัง ISP จำลองสองราย | Single cloud VM, WireGuard และ `nftables` จริง พร้อม Windows client 3 VM ในโปรเจกต์ `Mango-VPN-TrackB` | Linux GNS3 host, GNS3 v3.1+, QEMU/KVM, Docker, Go 1.26+, `wireguard-tools`, MikroTik CHR, Ubuntu 24.04 cloud image และ Windows 10/11 QEMU templates |
| **Track C: ติดตั้งบน Cloud VM** ([บทที่ 03](03-track-c-cloud-deployment.md)) | คุณต้องการติดตั้งสแต็ก Docker ทั้งชุดบน Cloud VM ที่ควบคุมเอง โดยใช้ AWS EC2 Ubuntu 24.04 เป็นตัวอย่างหลัก | API, Portal, PostgreSQL และ VPN Gateway บน VM เดียว พร้อม HTTPS อัตโนมัติผ่าน Caddy และ Let's Encrypt | Cloud VM, Docker พร้อม Compose v2, Elastic IP และ Security Group; ใช้ `sslip.io` หรือโดเมนจริงสำหรับ HTTPS |

Track A เป็นจุดเริ่มต้นที่เหมาะสมสำหรับเกือบทุกคน ส่วน Track B และ Track C ต้องตั้งค่ามากกว่า; Track C มีค่าใช้จ่ายตาม Cloud VM และทรัพยากรที่จัดสรร

## สารบัญบท

| # | บท | เนื้อหา |
|---|---|---|
| 00 | [ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) | ภาพรวมของระบบ วงจรชีวิตการเชื่อมต่อ v2 การตรวจความพร้อม และการตั้งค่า `.env` |
| 01 | [Track A: พัฒนาในเครื่องแบบไม่ใช้ Docker](01-track-a-local-dev.md) | PostgreSQL แบบฝังตัว การ Seed บัญชีแอดมิน และการเปิดระบบห้าเทอร์มินัล |
| 02 | [Track B: ห้องแล็บ GNS3 จำลองคลาวด์](02-track-b-gns3-mock-cloud.md) | Part 0 เตรียม host แล้วทำหนึ่งโปรเจกต์ GNS3 `Mango-VPN-TrackB`: ISP จำลองสองราย, Windows desktop สามเครื่อง และ Linux server แบบ EC2 ที่รัน control plane ด้วย Docker Compose |
| 03 | [Track C: การติดตั้งบน Cloud VM](03-track-c-cloud-deployment.md) | การติดตั้งบน Cloud VM เครื่องเดียว (AWS EC2 Ubuntu 24.04 + Docker Compose + Caddy HTTPS) พร้อมตัวเลือกเว็บเป้าหมายทดสอบ 3 โซน และการเชื่อมต่อทรัพยากรส่วนตัวใน AWS VPC |
| 04 | [คู่มือการทดสอบแบบทีละขั้นตอน](04-testing-playbook.md) | ภารกิจที่ 1 ถึง 4 บนพอร์ทัล การตรวจสอบ Gateway และชุดทดสอบอัตโนมัติ |
| 05 | [การแก้ไขปัญหาและอ้างอิง](05-troubleshooting-and-reference.md) | ตารางอาการผิดปกติ ตารางตัวแปรสภาพแวดล้อม และการปิดระบบอย่างถูกต้องของทุก Track |
| 06 | [ภาคผนวก: Docker Smoke Test ในเครื่อง](06-appendix-local-docker-smoke-test.md) | สแต็ก Docker, Test target แบบเลือกใช้ และ Role Harness บน localhost |

หากคุณเพิ่งเริ่มต้น ให้อ่านตามลำดับนี้: **00 แล้ว 01 แล้ว 04** ใช้ **05** ทุกครั้งที่ผลลัพธ์ไม่ตรงกับหัวข้อ **สิ่งที่ควรเห็น**

> 🌐 ต้องการอ่านฉบับภาษาอังกฤษ? ดูที่ [`docs/en/tutorial/README.md`](../../en/tutorial/README.md) และบทต่างๆ ใน [`docs/en/tutorial/`](../../en/tutorial/00-overview-and-setup.md)
