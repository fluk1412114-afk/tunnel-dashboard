<div align="center">

# Tunnel Dashboard (TD)

**จัดการ Tunnel และเครื่องมือ AI บน Windows ได้จากแดชบอร์ดเดียว**

ควบคุมการเชื่อมต่อ OpenAI Tunnel, จัดการหลาย Tunnel, ใช้งาน Remote MCP Bridge และ Serena พร้อมติดตามสถานะกับ Log ได้ในที่เดียว

[⬇️ ดาวน์โหลดรุ่นล่าสุด](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/latest) · [🚀 เริ่มต้นใช้งาน](#-เริ่มต้นใช้งาน) · [✨ ความสามารถ](#-ความสามารถ) · [📚 เอกสาร](#-เอกสารเพิ่มเติม)

![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4?logo=windows&logoColor=white)
![Node.js 22](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Remote%20MCP-6C5CE7.svg)

</div>

---

## ✨ ภาพรวม

Tunnel Dashboard (TD) เป็นแดชบอร์ดสำหรับ Windows ที่รวมการจัดการ OpenAI Tunnel, Remote MCP Bridge และ Serena ไว้ในหน้าเดียว ช่วยลดการสลับหน้าต่างและทำให้ตรวจสอบการทำงานได้สะดวกขึ้น

เหมาะสำหรับผู้ที่ต้องการเชื่อมต่อเครื่องมือในเครื่องเข้ากับระบบ AI และต้องการเห็นสถานะการเชื่อมต่อ การใช้งาน และ Log อย่างชัดเจน

## 🚀 ความสามารถ

| ความสามารถ | รายละเอียด |
|---|---|
| **Tunnel Control** | ดูสถานะ เริ่ม หยุด และเชื่อมต่อ Tunnel ใหม่ |
| **Multi-Tunnel** | จัดการหลาย Tunnel แยก ID, API Key, Profile, Port และ Process |
| **Remote MCP Bridge** | เชื่อมต่อเครื่องมือในเครื่องและ Serena ผ่าน MCP |
| **Serena Manager** | ติดตั้งหรืออัปเดต uv และ Serena พร้อมกำหนด Workspace |
| **Microsoft Edge** | เชื่อมต่อส่วนขยาย Edge เพื่อดูแท็บ อ่านหน้าเว็บ คลิก และกรอกข้อความ |
| **Usage Monitor** | ติดตามสถิติการเรียกใช้เครื่องมือและ Token โดยประมาณ |
| **Live Log** | ดูกิจกรรมและผลการทำงานของเครื่องมืออย่างต่อเนื่อง |
| **Auto Reconnect / Watchdog** | ตรวจสอบและช่วยกู้คืนการเชื่อมต่อตามเงื่อนไขของระบบ |

## 🧭 เริ่มต้นใช้งาน

### 1. ดาวน์โหลดและเปิดโปรแกรม

1. ดาวน์โหลดไฟล์ ZIP รุ่นล่าสุดจาก [GitHub Releases](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/latest)
2. แตกไฟล์ไว้ในโฟลเดอร์ที่ต้องการ
3. เปิดไฟล์ `Start-Dashboard.bat`
4. เปิดหน้า Dashboard ที่ [http://127.0.0.1:3211/ui](http://127.0.0.1:3211/ui)

### 2. ตั้งค่าการเชื่อมต่อ

1. ไปที่ **Overview + Settings**
2. กำหนด Tunnel ID และ OpenAI API Key
3. หากต้องการใช้ Serena ให้ติดตั้ง uv และ Serena แล้วกำหนด Workspace
4. กด **Start Tunnel** และตรวจสอบสถานะการเชื่อมต่อ

> **หมายเหตุ:** Portable Release รวม Node.js และ Bridge dependencies ไว้แล้ว ไม่จำเป็นต้องติดตั้ง Node.js แยกบนเครื่องที่ใช้รันโปรแกรม

## 🔀 จัดการหลาย Tunnel

1. เปิดหน้า **Overview + Settings**
2. ไปที่ส่วน **Multi-Tunnel**
3. กรอกชื่อ Tunnel, Tunnel ID และ API Key
4. กด **เพิ่ม Tunnel**
5. ใช้ปุ่มบนการ์ดเพื่อเริ่มหรือหยุด Tunnel ที่ต้องการ

แต่ละ Tunnel มีการตั้งค่าและ Credential แยกจากกัน การหยุด Tunnel หนึ่งจะไม่สั่งหยุด Tunnel อื่น

## 🔐 ความปลอดภัยและข้อมูล

- Dashboard เปิดให้เข้าถึงจากเครื่องนี้เท่านั้นผ่าน `127.0.0.1:3211`
- API Key เข้ารหัสด้วย **Windows DPAPI** และผูกกับ Windows เครื่องที่บันทึกคีย์
- อย่าแชร์ API Key, Credential หรือ Tunnel Profile ที่ตั้งค่าแล้ว
- ข้อมูลตั้งค่า ประวัติ Usage และ Log เก็บไว้ในโฟลเดอร์ผู้ใช้ของ Windows ไม่ได้เก็บไว้ใน GitHub
- เมื่อติดตั้งเวอร์ชันใหม่ อย่าลบโฟลเดอร์ข้อมูลเหล่านี้:
  - `%APPDATA%\TunnelDashboard`
  - `%APPDATA%\tunnel-client`
  - `%LOCALAPPDATA%\TunnelDashboard`

## 🛠️ สำหรับนักพัฒนา

**สิ่งที่ต้องมี:** Node.js 22 LTS หรือรุ่นใหม่ที่โครงการรองรับ

ติดตั้ง Bridge dependencies และเริ่มระบบ:

```powershell
npm ci --prefix remote-mcp-bridge
node server.mjs
```

ทดสอบ Multi-Tunnel:

```powershell
npm test
```

สร้าง Portable Release:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Build-Portable.ps1
```

สร้าง Windows Desktop installer (Tauri):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Build-Desktop.ps1
```

## 📚 เอกสารเพิ่มเติม

- [คู่มือติดตั้งและใช้งานภาษาไทย](docs/MULTI-TUNNEL-USER-GUIDE.md)
- [โครงสร้างโปรเจกต์](docs/PROJECT-STRUCTURE.md)
- [สถาปัตยกรรม Windows Desktop](docs/DESKTOP-ARCHITECTURE.md)
- [รายละเอียด Multi-Tunnel](docs/MULTI-TUNNEL-ARCHITECTURE.md)

---

<div align="center">

**Tunnel Dashboard (TD)** · Windows x64

ดาวน์โหลดรุ่นล่าสุดจาก [GitHub Releases](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/latest) · แจ้งปัญหาหรือข้อเสนอแนะผ่าน [GitHub Issues](https://github.com/fluk1412114-afk/tunnel-dashboard/issues)

</div>
