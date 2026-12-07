> 🌐 **Language / ภาษา**: [🇬🇧 English (`docs/en/tutorial/README.md`)](../../en/tutorial/README.md) | **🇹🇭 ภาษาไทย (`docs/th/tutorial/README.md`)**

# MANGO VPN v2: คู่มือสำหรับผู้เริ่มต้น (สารบัญ)

ยินดีต้อนรับ! คู่มือนี้จะพาคุณจากการดาวน์โหลดโปรเจกต์ไปจนถึงการตั้งค่า MANGO VPN v2 ที่ใช้งานได้บน **Windows (PowerShell)** หรือ **Linux (Bash)** แบ่งเนื้อหาเป็นบทสั้นๆ เพื่อให้คุณอ่านเฉพาะส่วนที่ต้องใช้ เริ่มจากบทที่ 00 แล้วทำตาม Track ที่คุณเลือก

MANGO VPN v2 ใช้ **Headscale** เป็น Headless Control Plane ร่วมกับ **Tailscale Client ทางการ** ทุกบทบาทติดตั้ง Tailscale app บนอุปกรณ์ของตน แล้วใช้ Pre-Auth Key ที่ระบบออกให้เพื่อเข้าสู่ tailnet โดยไม่มีการดาวน์โหลดไฟล์ `.conf` อีกต่อไป (ดู [ADR 0002](../../../adr/0002-headscale-control-plane.md))

> **หมายเหตุด้านความปลอดภัย:** นี่คือการตั้งค่าสำหรับการพัฒนาและการสาธิตในเครื่องเท่านั้น ไม่ใช่การนำขึ้นใช้งานจริง (Production) โปรดเก็บไฟล์ `.env` ไว้เป็นความลับ และอย่านำค่า Secret ที่สร้างขึ้นไปใช้ที่อื่น

## เลือก Track ไหนดี?

| Track | เลือกตัวนี้ถ้า… | สิ่งที่พิสูจน์ได้ | สิ่งที่ต้องเตรียม |
|---|---|---|---|
| **Track A: พัฒนาในเครื่อง** ([บทที่ 01](01-track-a-local-dev.md)) | คุณกำลังเรียนรู้พอร์ทัล, Admin CRUD, Headscale และการสร้าง Pre-Auth Key | การล็อกอินด้วย TOTP, API, Admin CRUD, Headscale Nodes, Pre-Auth Keys, HuJSON ACL Policy Editor — **ไม่มีการเปิดอุโมงค์ WireGuard จริงบนเครื่อง dev** | Node.js 18+, Docker (สำหรับ Headscale), แอป TOTP Authenticator |
| **Track C: ติดตั้งบน Cloud VM** ([บทที่ 03](03-track-c-cloud-deployment.md)) | คุณต้องการติดตั้งสแต็ก Docker ทั้งชุดบน Cloud VM เครื่องเดียว โดยใช้ Caddy HTTPS + Headscale | Docker Compose (postgres, headscale, api, portal, caddy), Subnet Router (`tag:router`), Tailscale clients จำลองผ่าน Docker | Cloud VM, Docker พร้อม Compose v2 |

**Track B (GNS3)** — ห้องแล็บ v1 เดิมถูกย้ายไปเก็บถาวรที่ `archive/v1-gns3/` หากต้องการอ่านประกอบเท่านั้น

## สารบัญบท

| # | บท | เนื้อหา |
|---|---|---|
| 00 | [ภาพรวมและการเตรียมระบบ](00-overview-and-setup.md) | ภาพรวมของระบบ วงจรชีวิตการเชื่อมต่อ v2 การตรวจความพร้อม และการตั้งค่า `.env` |
| 01 | [Track A: พัฒนาในเครื่อง](01-track-a-local-dev.md) | PostgreSQL แบบฝังตัว, Headscale Docker, Seed บัญชี และการเปิดบริการพัฒนา |
| 03 | [Track C: การติดตั้งบน Cloud VM](03-track-c-cloud-deployment.md) | การติดตั้งบน Cloud VM เครื่องเดียว (postgres, headscale, api, portal, caddy HTTPS, Subnet Router) |
| 04 | [คู่มือการทดสอบแบบทีละขั้นตอน](04-testing-playbook.md) | สร้างบัญชี Staff/Customer, TOTP MFA, Pre-Auth Keys, ทดสอบ Tailscale clients จำลอง, HuJSON ACL Editing, การเพิกถอน Nodes/Keys |
| 05 | [การแก้ไขปัญหาและอ้างอิง](05-troubleshooting-and-reference.md) | ตาราง Ports, ตัวแปรสภาพแวดล้อม, คำสั่ง Headscale CLI และปัญหาที่พบบ่อย |
| 06 | [ภาคผนวก: Docker Smoke Test ในเครื่อง](06-appendix-local-docker-smoke-test.md) | การทดสอบ Headscale + test-targets + Tailscale client จำลองผ่าน Docker |

หากคุณเพิ่งเริ่มต้น ให้อ่านตามลำดับนี้: **00 แล้ว 01 แล้ว 04** ใช้ **05** ทุกครั้งที่ผลลัพธ์ไม่ตรงกับหัวข้อ **สิ่งที่ควรเห็น**

> 🌐 ต้องการอ่านฉบับภาษาอังกฤษ? ดูที่ [`docs/en/tutorial/README.md`](../../en/tutorial/README.md) และบทต่างๆ ใน [`docs/en/tutorial/`](../../en/tutorial/00-overview-and-setup.md)
