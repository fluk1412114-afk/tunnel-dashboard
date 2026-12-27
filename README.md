<div align="center">

# Tunnel Dashboard (TD)

**จัดการ Tunnel, Remote MCP และเครื่องมือบน Windows ได้จากจุดเดียว**

แดชบอร์ดสำหรับดูแลการเชื่อมต่อ จัดการหลาย Tunnel และติดตามการทำงานของ MCP Bridge ได้สะดวกในหน้าเดียว

[เริ่มต้นใช้งาน](#-เริ่มต้นใช้งาน) · [ความสามารถ](#-ความสามารถ) · [คู่มือ](#-เอกสารเพิ่มเติม) · [GitHub Releases](https://github.com/fluk1412114-afk/tunnel-dashboard/releases)

![Platform](https://img.shields.io/badge/Platform-Windows%20x64-2563eb?style=for-the-badge&logo=windows&logoColor=white)
![Node.js](https://img.shields.io/badge/Runtime-Node.js%2022-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![MCP](https://img.shields.io/badge/Integration-Remote%20MCP-7c3aed?style=for-the-badge)

</div>

---

## ✨ ภาพรวม

Tunnel Dashboard (TD) ช่วยให้คุณจัดการ OpenAI Tunnel, Remote MCP Bridge และ Serena บน Windows โดยไม่ต้องสลับไปมาหลายหน้าต่าง

เหมาะสำหรับผู้ที่ต้องการเชื่อมต่อเครื่องมือในเครื่องเข้ากับระบบ AI พร้อมดูสถานะและประวัติการทำงานได้อย่างชัดเจน

## 🚀 ความสามารถ

| ความสามารถ | รายละเอียด |
|---|---|
| **Tunnel Control** | ตรวจสอบสถานะ เริ่ม หยุด และเชื่อมต่อใหม่ |
| **Multi-Tunnel** | จัดการ Tunnel หลายชุด โดยแยก ID, API Key, Profile, Port และ Process |
| **Remote MCP Bridge** | เชื่อมต่อเครื่องมือในเครื่องและ Serena ผ่าน MCP |
| **Serena Manager** | ติดตั้งหรืออัปเดต uv และ Serena พร้อมกำหนด Workspace |
| **Microsoft Edge** | เชื่อมต่อส่วนขยาย Edge เพื่อดูแท็บ อ่านหน้าเว็บ คลิก และกรอกข้อความ |
| **Usage Monitor** | ดูสถิติการเรียกใช้เครื่องมือและ Token โดยประมาณ |
| **Live Log** | ติดตามกิจกรรมและผลการทำงานของเครื่องมือแบบต่อเนื่อง |
| **Auto Reconnect / Watchdog** | ช่วยตรวจสอบและกู้คืนการเชื่อมต่อเมื่อเกิดปัญหาตามเงื่อนไขของระบบ |

## 🧭 เริ่มต้นใช้งาน

1. ดาวน์โหลดไฟล์ ZIP รุ่นล่าสุดจาก [GitHub Releases](https://github.com/fluk1412114-afk/tunnel-dashboard/releases)
2. แตกไฟล์ไว้ในโฟลเดอร์ที่ต้องการ และใช้งานจากโฟลเดอร์เดิม
3. เปิด `Start-Dashboard.bat`
4. เปิด Dashboard: [http://127.0.0.1:3211/ui](http://127.0.0.1:3211/ui)
5. ไปที่ **Overview + Settings** แล้วตั้งค่า Tunnel ID และ OpenAI API Key
6. ติดตั้ง uv และ Serena หากต้องการใช้งาน พร้อมกำหนด Workspace
7. กด **Start Tunnel** แล้วตรวจสอบสถานะการเชื่อมต่อ

> **หมายเหตุ:** Portable Release รวม Node.js และ Bridge dependencies ไว้แล้ว ไม่จำเป็นต้องติดตั้ง Node.js แยกบนเครื่องที่ใช้รันโปรแกรม

## 🔀 จัดการหลาย Tunnel

1. เปิดหน้า **Overview + Settings**
2. กรอกชื่อ Tunnel, Tunnel ID และ API Key ในส่วน **Multi-Tunnel**
3. กด **เพิ่ม Tunnel**
4. ใช้ปุ่มบนการ์ดเพื่อเริ่มหรือหยุด Tunnel ที่ต้องการ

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

หากพบปัญหาหรือมีข้อเสนอแนะ สามารถเปิด [Issue](https://github.com/fluk1412114-afk/tunnel-dashboard/issues) ได้ที่ GitHub

</div>