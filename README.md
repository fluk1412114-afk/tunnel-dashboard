# Tunnel Dashboard (TD)

**Tunnel Dashboard (TD)** คือโปรแกรมสำหรับจัดการ OpenAI Tunnel, Remote MCP Bridge และ Serena บน Windows จากหน้า Dashboard เดียว

## ความสามารถหลัก

- **จัดการ Tunnel:** ดูสถานะ เริ่ม หยุด และเริ่มการเชื่อมต่อใหม่
- **Multi-Tunnel:** เพิ่ม Tunnel ได้หลายชุด แต่ละชุดมี Tunnel ID, API Key, Profile, Port และ Process แยกจากกัน
- **จัดการ Serena:** ติดตั้งหรืออัปเดต uv และ Serena พร้อมกำหนด Workspace สำหรับโปรเจกต์
- **Remote MCP Bridge:** เชื่อมต่อเครื่องมือในเครื่องและ Serena ผ่าน MCP
- **ควบคุม Microsoft Edge:** ใช้ส่วนขยาย Edge ที่จับคู่กับ Bridge เพื่อดูแท็บ อ่านหน้าเว็บ คลิก และกรอกข้อความ
- **Usage Monitor และ Live Log:** ดูการเรียกใช้ MCP เครื่องมือที่ทำงาน ผลลัพธ์ และสถิติการใช้งานโดยประมาณ
- **Auto Reconnect และ Watchdog:** ช่วยตรวจสุขภาพและกู้คืน Dashboard หรือ Tunnel เมื่อพบปัญหาตามเงื่อนไขที่กำหนด

## ติดตั้งและเริ่มใช้งาน

1. ดาวน์โหลดไฟล์ ZIP รุ่นล่าสุดจาก [GitHub Releases](https://github.com/fluk1412114-afk/tunnel-dashboard/releases)
2. แตกไฟล์ ZIP ไว้ในโฟลเดอร์ที่ต้องการ และเก็บไว้ที่เดิม
3. เปิดไฟล์ `Start-Dashboard.bat`
4. เปิดหน้า Dashboard ที่ [http://127.0.0.1:3211/ui](http://127.0.0.1:3211/ui)
5. เข้า **Overview + Settings** แล้วตั้งค่า Tunnel ID และ OpenAI API Key
6. ติดตั้ง uv และ Serena หากยังไม่มี จากนั้นกำหนด Workspace ตามต้องการ
7. กด **Start Tunnel** และรอจนสถานะพร้อมใช้งาน

ไฟล์ Portable Release มี Node.js และ Bridge dependencies รวมอยู่แล้ว จึงไม่ต้องติดตั้ง Node.js แยกบนเครื่องที่ใช้งาน

## ใช้งาน Multi-Tunnel

1. ไปที่ **Overview + Settings**
2. กรอกชื่อ Tunnel, Tunnel ID และ API Key ในส่วน Multi-Tunnel
3. กด **เพิ่ม Tunnel**
4. กดเริ่มหรือหยุดจากการ์ดของ Tunnel ที่ต้องการ

แต่ละ Tunnel จัดเก็บข้อมูลและ Credential แยกกัน การหยุด Tunnel หนึ่งจะไม่สั่งหยุด Tunnel อื่น

## ความปลอดภัยและข้อมูลในเครื่อง

- Dashboard เปิดให้เข้าถึงเฉพาะเครื่องนี้ที่ `127.0.0.1:3211`
- API Key ถูกเข้ารหัสด้วย Windows DPAPI และผูกกับเครื่อง Windows ที่บันทึกคีย์
- ไม่ควรส่งต่อ API Key, ไฟล์ Credential หรือ Tunnel Profile ที่ตั้งค่าแล้วให้ผู้อื่น
- ข้อมูลตั้งค่า ประวัติ Usage และ Log เก็บไว้ในโฟลเดอร์ผู้ใช้ของ Windows ไม่ได้เก็บไว้ใน GitHub
- เมื่ออัปเดตโปรแกรม ให้แทนที่เฉพาะไฟล์โปรแกรม และอย่าลบโฟลเดอร์ข้อมูลใน `%APPDATA%\TunnelDashboard`, `%APPDATA%\tunnel-client` หรือ `%LOCALAPPDATA%\TunnelDashboard`

## สำหรับนักพัฒนา

ต้องมี Node.js 22 LTS หรือรุ่นใหม่ที่โครงการรองรับ แล้วรันคำสั่ง:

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

## คู่มือเพิ่มเติม

- [คู่มือติดตั้งและใช้งานภาษาไทย](docs/MULTI-TUNNEL-USER-GUIDE.md)
- [โครงสร้างโปรเจกต์](docs/PROJECT-STRUCTURE.md)
- [สถาปัตยกรรม Windows Desktop](docs/DESKTOP-ARCHITECTURE.md)
- [รายละเอียด Multi-Tunnel](docs/MULTI-TUNNEL-ARCHITECTURE.md)

---

**ระบบรองรับ Windows x64** และต้องเชื่อมต่ออินเทอร์เน็ตเพื่อใช้งานบริการ OpenAI
