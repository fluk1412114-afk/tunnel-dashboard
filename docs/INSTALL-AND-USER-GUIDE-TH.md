# คู่มือติดตั้งและใช้งาน Tunnel Dashboard (TD)

> คู่มือนี้อิงจากโค้ดใน Repository ณ วันที่จัดทำ ใช้สำหรับ Windows 10/11 x64 และรุ่นปัจจุบันที่ทำงานแบบ **Single Tunnel** เท่านั้น

## สถานะไฟล์ดาวน์โหลด

ขณะจัดทำเอกสารนี้ Repository ยังไม่มี GitHub Release ที่เผยแพร่ Portable ZIP ให้ดาวน์โหลด ดังนั้นให้ติดตั้งจาก Source ZIP ตามขั้นตอนด้านล่างก่อน อย่าเข้าใจว่าไฟล์ Portable พร้อมดาวน์โหลดอยู่ในหน้า Releases แล้ว

- [เปิด Repository](https://github.com/fluk1412114-afk/tunnel-dashboard)
- [ดาวน์โหลด Source ZIP](https://github.com/fluk1412114-afk/tunnel-dashboard/archive/refs/heads/main.zip)
- [หน้า Releases](https://github.com/fluk1412114-afk/tunnel-dashboard/releases) — จะมีไฟล์ Portable ให้ดาวน์โหลดก็ต่อเมื่อมีการเผยแพร่ Release แล้ว

## 1. สิ่งที่ต้องเตรียม

1. Windows 10/11 รุ่น 64-bit
2. อินเทอร์เน็ตสำหรับดาวน์โหลด Node.js, Bridge dependencies และเชื่อมต่อ OpenAI
3. สิทธิ์เข้าถึง GitHub Repository นี้ (Repository เป็น Private)
4. Tunnel ID จาก [OpenAI Tunnel settings](https://platform.openai.com/settings/organization/tunnels)
5. OpenAI API Key จาก [OpenAI API Keys](https://platform.openai.com/api-keys)
6. Node.js 22 LTS พร้อม npm — จำเป็นสำหรับการติดตั้งจาก Source ZIP

## 2. ลำดับการติดตั้งสำหรับผู้ใช้ Source ZIP

### ขั้นที่ 1 — ดาวน์โหลดและแตกไฟล์

1. เปิด [Source ZIP](https://github.com/fluk1412114-afk/tunnel-dashboard/archive/refs/heads/main.zip) หลังลงชื่อเข้า GitHub ด้วยบัญชีที่มีสิทธิ์เข้าถึง Repository
2. แตก ZIP ทั้งโฟลเดอร์ไปยังตำแหน่งถาวร เช่น `D:\\Apps\\TunnelDashboard`
3. อย่าย้ายโฟลเดอร์หลังตั้งค่าเสร็จ เพราะโปรไฟล์ Tunnel และงานเริ่มอัตโนมัติอาจอ้างอิงตำแหน่งโปรแกรม

### ขั้นที่ 2 — ติดตั้ง Node.js

1. ดาวน์โหลดและติดตั้ง Node.js 22 LTS จาก [nodejs.org](https://nodejs.org/en/download)
2. ใช้ตัวติดตั้ง Windows x64 และคงตัวเลือกติดตั้ง npm ไว้
3. ปิดและเปิด Command Prompt/PowerShell ใหม่หลังติดตั้ง หาก Windows ยังไม่รู้จักคำสั่ง `node` หรือ `npm`

ตรวจสอบได้ด้วยคำสั่ง:

```powershell
node --version
npm --version
```

ควรเห็น Node.js สายเวอร์ชัน 22.x และ npm แสดงหมายเลขเวอร์ชัน

### ขั้นที่ 3 — เริ่ม Dashboard

1. เปิดโฟลเดอร์ที่แตกไฟล์ไว้
2. ดับเบิลคลิก `Start-Dashboard.bat`
3. ครั้งแรก สคริปต์จะตรวจ Bridge dependencies หากยังไม่มี จะเรียก `npm ci --prefix remote-mcp-bridge --no-audit --no-fund` ให้อัตโนมัติ
4. เมื่อ Dashboard พร้อม ระบบจะเปิดหน้า `http://127.0.0.1:3211/ui`

ไม่ต้องเปิด `server.mjs` ซ้ำด้วยตนเอง หากใช้ `Start-Dashboard.bat` อยู่แล้ว

### ขั้นที่ 4 — ตั้งค่า Tunnel และ API Key

1. เปิดแท็บ **Overview + Settings**
2. วาง Tunnel ID ในช่อง **Tunnel ID** แล้วกดบันทึก
3. วาง OpenAI API Key ในช่อง **OpenAI API Key** แล้วกดบันทึก
4. ใช้ API Key ของเครื่องนี้โดยเฉพาะ อย่าใช้ไฟล์ Credential หรือ Tunnel profile ที่คัดลอกจากเครื่องอื่น

Dashboard จะเก็บ API Key แบบเข้ารหัสด้วย Windows DPAPI ในเครื่องนี้

### ขั้นที่ 5 — เตรียม uv และ Serena

เลือกวิธีใดวิธีหนึ่ง:

- **แนะนำ:** กด **ติดตั้ง / อัปเดต Serena** ในหน้า Overview + Settings ระบบจะตรวจ uv และติดตั้ง uv ให้อัตโนมัติหากยังไม่มี จากนั้นติดตั้ง Serena
- หรือกด **ติดตั้ง uv** แยกก่อน แล้วจึงกด **ติดตั้ง / อัปเดต Serena**

ไม่จำเป็นต้องติดตั้ง uv ซ้ำ หาก Serena installer ทำงานสำเร็จแล้ว

> หากข้ามขั้นตอนนี้ เมื่อกดเริ่ม Tunnel ระบบจะตรวจและติดตั้ง Serena พร้อม uv ที่จำเป็นให้อัตโนมัติด้วย

### ขั้นที่ 6 — เริ่ม Tunnel

1. ตรวจว่า Tunnel ID และ API Key บันทึกแล้ว
2. กด **เริ่มทำงาน** (Start Tunnel)
3. ในการเริ่มครั้งแรก Dashboard จะเตรียม Tunnel Client ที่มากับโปรเจกต์ไปยังโฟลเดอร์ผู้ใช้ และสร้าง/ปรับ Tunnel profile ให้เรียก Remote MCP Bridge
4. รอจนสถานะ Tunnel, Bridge และ Serena พร้อมใช้งาน

Remote MCP Bridge เป็นส่วนหนึ่งของ Tunnel Dashboard ไม่ใช่แอปอีกตัวที่ต้องเปิดเอง ส่วน Source ZIP จะติดตั้ง dependencies ของ Bridge ในขั้นที่ 3

## 3. ตรวจสอบว่าติดตั้งสำเร็จ

ตรวจจากหน้า Overview + Settings และ Usage Monitor + Terminal:

- Tunnel แสดงสถานะพร้อมใช้งาน (Connected)
- Bridge แสดง Ready
- Serena แสดง Connected/Ready และมี MCP Tools มากกว่า 0
- ไม่มี Error ล่าสุดที่ยังไม่ได้แก้ไขใน Terminal

หน้า Dashboard ใช้งานเฉพาะเครื่องนี้ที่ `http://127.0.0.1:3211/ui` ไม่ได้เปิดให้เครื่องอื่นในเครือข่ายเข้าถึง

## 4. วิธีใช้งานประจำวัน

- เปิด `Start-Dashboard.bat` เพื่อเริ่ม Dashboard
- **Usage Monitor + Terminal** ใช้ดู Usage, สถานะการเรียก MCP Tools และกิจกรรมล่าสุด
- **Overview + Settings** ใช้ดูสถานะรวม จัดการ Tunnel ID/API Key, uv และ Serena
- **เริ่มทำงาน (Start Tunnel)** เพื่อเชื่อมต่อ Tunnel
- **หยุด (Stop)** เพื่อหยุด Tunnel และปิด Auto Reconnect
- **เริ่มใหม่ (Restart Tunnel)** ใช้เมื่อจำเป็นต้องสร้าง Tunnel session ใหม่ เช่น เปลี่ยน Tunnel ID แล้วต้องการให้ session ใหม่เริ่มด้วยค่าดังกล่าว

อย่ากด Restart ซ้ำเพียงเพราะ Bridge กำลังเริ่มต้น หาก Tunnel ยังเปิดพอร์ตอยู่ Dashboard จะพยายามรักษา session เดิมไว้และแสดงสถานะที่เหมาะสม

## 5. ติดตั้งให้เริ่มอัตโนมัติเมื่อเข้า Windows (ไม่บังคับ)

หลังจากติดตั้งและทดสอบการเริ่ม Dashboard ด้วยตนเองแล้ว:

1. เปิด PowerShell ในโฟลเดอร์โปรเจกต์
2. รัน:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\Install-AutoStartup.ps1
```

3. เมื่อต้องการยกเลิก ให้รัน:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\Uninstall-AutoStartup.ps1
```

การตั้งค่านี้สร้าง Scheduled Task สำหรับเริ่ม Dashboard หลังลงชื่อเข้า Windows ไม่จำเป็นต่อการใช้งานแบบเปิดด้วยตนเอง

## 6. สำหรับนักพัฒนา

หากใช้ Git clone แทน Source ZIP ให้ติดตั้ง Node.js 22 LTS และ npm ก่อน จากนั้นเปิด PowerShell ในโฟลเดอร์ Repository แล้วรัน:

```powershell
npm ci --prefix remote-mcp-bridge
.\\Start-Dashboard.bat
```

หากต้องการสร้าง Portable ZIP ด้วยตนเอง (ไม่ใช่การดาวน์โหลด Release):

```powershell
powershell -ExecutionPolicy Bypass -File .\\scripts\\Build-Portable.ps1
```

สคริปต์ Build จะดาวน์โหลด Node.js 22 LTS, เตรียม Bridge dependencies และสร้าง ZIP พร้อม SHA-256 ไว้ในโฟลเดอร์ `dist\\` ต้องตรวจสอบแพ็กเกจก่อนนำไปแจกจ่าย และต้องเผยแพร่เป็น GitHub Release แยกต่างหากจึงจะมีไฟล์ให้ผู้ใช้ทั่วไปดาวน์โหลดจากหน้า Releases

## 7. แก้ปัญหาเบื้องต้น

| อาการ | วิธีตรวจสอบ |
|---|---|
| ดับเบิลคลิกแล้วแจ้งว่าไม่พบ Node.js | ติดตั้ง Node.js 22 LTS x64 แล้วเปิดหน้าต่างใหม่ก่อนลองอีกครั้ง |
| ติดตั้ง Bridge dependencies ไม่สำเร็จ | ตรวจอินเทอร์เน็ตและ npm จากนั้นเปิด Command Prompt ในโฟลเดอร์โปรเจกต์แล้วรัน `npm ci --prefix remote-mcp-bridge` |
| หน้า Dashboard เปิดไม่ได้ | ตรวจว่าหน้าต่างเริ่มทำงานรายงานข้อผิดพลาดหรือไม่ และพอร์ต 3211 ถูกใช้งานโดยโปรแกรมอื่นหรือไม่ |
| Tunnel ID ไม่ผ่าน | ตรวจว่าใช้ ID จาก OpenAI Tunnel settings และคัดลอกครบถ้วน |
| API Key ไม่ผ่าน | ตรวจ Key, สิทธิ์การใช้งาน และบันทึก Key ใหม่ในเครื่องนี้ |
| Tunnel พร้อม แต่ Bridge ยังไม่ Ready | อ่าน Terminal และ Log ก่อน อย่า Restart ซ้ำทันที |
| Serena ไม่พร้อม | กดติดตั้ง/อัปเดต Serena แล้วตรวจสถานะ uv และ Serena อีกครั้ง |

## 8. ตำแหน่งข้อมูลในเครื่อง

- Dashboard logs และ Activity: `%APPDATA%\\TunnelDashboard\\`
- Tunnel Client profile: `%APPDATA%\\tunnel-client\\remote-mcp.yaml`
- API Key ที่เข้ารหัส: `%LOCALAPPDATA%\\TunnelDashboard\\api-key.dpapi`
- uv: `%USERPROFILE%\\.local\\bin\\uv.exe`
- Serena: `%USERPROFILE%\\.local\\bin\\serena.exe`

อย่าเผยแพร่ API Key, ไฟล์ DPAPI, Tunnel profile, Log หรือข้อมูลการใช้งานส่วนตัวลง Repository และอย่าลบ Log/Backup เพื่อแก้ปัญหาโดยยังไม่ตรวจสอบ

## 9. ขอบเขตของรุ่นปัจจุบัน

- รองรับ Windows x64
- ทำงานแบบ Single Tunnel เท่านั้น การเปลี่ยน Tunnel ID คือการเปลี่ยนค่าของ Tunnel ชุดเดิม ไม่ใช่การเพิ่ม Tunnel ที่ทำงานพร้อมกัน
- `apps/desktop` หรือ Desktop App แยกต่างหากยังไม่ใช่ Runtime ที่ใช้งานจริงในรุ่นนี้
- Multi-Tunnel และ Desktop App ต้องถือเป็นงานพัฒนาต่อ ไม่ใช่ความสามารถที่ติดตั้งใช้งานได้แล้ว
