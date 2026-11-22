# คู่มือผู้ใช้ Tunnel Dashboard (TD)

> เอกสารฉบับนี้ครอบคลุมการใช้งาน Legacy Default และ Multi-Tunnel รุ่นเริ่มต้น โดยแต่ละ Tunnel ใหม่มี Profile, Port, Process, API Key และ Bridge data แยกจากกัน

## 1. สิ่งที่ต้องเตรียม

- Windows 10/11 x64 และอินเทอร์เน็ต
- Tunnel ID จาก [OpenAI Tunnel settings](https://platform.openai.com/settings/organization/tunnels)
- OpenAI API Key จาก [OpenAI API Keys](https://platform.openai.com/api-keys)
- โฟลเดอร์โปรแกรมที่แตกไฟล์แล้ว ควรเก็บไว้ในตำแหน่งถาวร

**ข้อควรระวัง:** อย่าแชร์ API Key, ไฟล์ `api-key.dpapi` หรือไฟล์ Tunnel profile ที่ตั้งค่าแล้วให้ผู้อื่น แต่ละเครื่องควรบันทึก API Key และ Tunnel ID ของตนเอง

## 2. ลำดับการติดตั้ง

### ผู้ใช้ทั่วไป (Portable Release)

1. ดาวน์โหลด ZIP รุ่น `TunnelDashboard-Windows-x64-Node22` จากหน้า Releases และแตกไฟล์ทั้งโฟลเดอร์
2. เปิด `Start-Dashboard.bat` เพื่อเริ่ม Dashboard รุ่น Portable มี Node.js runtime และ Bridge dependencies มาให้แล้ว ไม่ต้องติดตั้ง Node.js หรือ npm แยก
3. เปิด `http://127.0.0.1:3211/ui` แล้วเข้าแท็บ **Overview + Settings**
4. ติดตั้ง `uv` ก่อน หากยังไม่มี โดยกด **ติดตั้ง uv** แล้วรอจน Dashboard ตรวจพบเวอร์ชัน
5. ติดตั้ง Serena โดยกด **ติดตั้ง / อัปเดต Serena** ระบบ Serena installer สามารถจัดการ uv เป็น prerequisite ได้ด้วย ตรวจสอบสถานะ Serena และ Workspace
6. Tunnel Client จะถูกคัดลอกจากไฟล์ที่มากับโปรแกรมไปยังโฟลเดอร์ผู้ใช้โดยอัตโนมัติเมื่อเริ่ม Tunnel ครั้งแรก
7. Remote MCP Bridge และ dependencies ถูกบรรจุอยู่ใน Portable Release แล้ว ไม่ต้องติดตั้งแยก
8. สร้างหรือคัดลอก Tunnel ID แล้วกรอกในช่อง **Tunnel ID** และกดบันทึก
9. สร้าง API Key แล้วกรอกในช่อง **OpenAI API Key** และกดบันทึก Dashboard เข้ารหัสคีย์ด้วย Windows DPAPI
10. กด **เริ่มทำงาน** และรอจนสถานะแสดงว่า Tunnel, Bridge และ Serena พร้อมใช้งาน

### อัปเดตเวอร์ชันเดิม (In-place Update)

1. ใช้โฟลเดอร์โปรแกรมเดิมและตำแหน่งเดิม ห้ามย้ายโฟลเดอร์หากยังมี Scheduled Task หรือ Tunnel profile อ้างถึง path เดิม
2. หาก Tunnel กำลังเชื่อมต่ออยู่ ให้หยุดจากหน้า Dashboard ก่อนตามความเหมาะสม แล้วปิด Dashboard และตรวจว่าพอร์ต `3211` ว่างก่อนแทนที่ไฟล์
3. แตก ZIP รุ่นใหม่ไปยังโฟลเดอร์ชั่วคราวก่อน ตรวจว่ามี `runtime\\node.exe`, `server.mjs`, `Start-Dashboard.bat`, `scripts\\Start-Dashboard.ps1` และ `remote-mcp-bridge\\node_modules` ครบ
4. คัดลอกไฟล์รุ่นใหม่ทับโฟลเดอร์โปรแกรมเดิม โดยไม่ลบโฟลเดอร์ข้อมูลผู้ใช้ใน `%APPDATA%` และ `%LOCALAPPDATA%`
5. เปิด `Start-Dashboard.bat` ตัวเปิดจะตรวจ Bridge dependencies ด้วย `npm ls` และซ่อมด้วย `npm ci` เฉพาะเมื่อพบว่าไม่ครบหรือเสีย
6. หากย้ายตำแหน่งโฟลเดอร์โปรแกรมจริง ให้ติดตั้ง Auto Startup ใหม่ด้วย `scripts\\Install-AutoStartup.ps1` เพราะ Scheduled Task เดิมอาจอ้าง path เก่า

**ข้อมูลที่ต้องคงไว้ระหว่างอัปเดต:** `%APPDATA%\\TunnelDashboard`, `%APPDATA%\\tunnel-client`, `%LOCALAPPDATA%\\TunnelDashboard` รวมถึง API Key ที่เข้ารหัส, Tunnel profiles, Multi-Tunnel registry, Serena workspace, Logs และ Usage ห้ามลบเพื่อแก้ปัญหาการอัปเดต

### นักพัฒนา (Source Checkout)

1. ติดตั้ง Node.js 22 LTS หรือรุ่นใหม่ที่โครงการรองรับ
2. เปิด PowerShell ในโฟลเดอร์โปรเจกต์
3. ติดตั้ง Bridge dependencies ด้วย `npm ci --prefix remote-mcp-bridge`
4. เริ่มด้วย `Start-Dashboard.bat` หรือ `node server.mjs`
5. ทำขั้นตอนตั้งค่า uv, Serena, Tunnel ID และ API Key ตามหัวข้อ Portable Release

> ลำดับ Dependency โดยสรุป: Node.js runtime → uv → Serena → Tunnel Client → Remote MCP Bridge → Tunnel ID/API Key → Start Tunnel สำหรับ Portable Release ส่วนใหญ่มี Node.js และ Bridge dependencies มาให้แล้ว และ Tunnel Client จะถูกเตรียมให้อัตโนมัติ

## 3. วิธีใช้งาน Dashboard

- **Usage Monitor + Terminal:** ดูกิจกรรม MCP, สถานะการทำงาน, Log และ Usage
- **Overview + Settings:** ดูสถานะรวม, เริ่ม/หยุด/เริ่ม Tunnel ใหม่, ตั้งค่า Tunnel ID และ API Key, ติดตั้ง uv/Serena
- **Start:** เริ่ม Tunnel และรอ Bridge/Serena readiness
- **Restart:** หยุด session ปัจจุบันและเริ่มใหม่ เหมาะเมื่อเปลี่ยน Tunnel ID หรือจำเป็นต้องสร้าง session ใหม่
- **Stop:** หยุด Tunnel และปิด Auto Reconnect
- **Auto Reconnect:** ระบบจะตรวจสุขภาพและพยายามเชื่อมต่อใหม่ตามนโยบาย backoff เมื่อ Tunnel listener หายไป

อย่ากด Restart เพียงเพราะ Bridge กำลังเริ่มต้น หาก Tunnel ยังฟังพอร์ตอยู่ Dashboard จะรายงานสถานะ degraded และไม่ควรรีเซ็ต session โดยไม่จำเป็น

## 4. ตรวจสอบว่าพร้อมใช้งานหรือยัง

1. Tunnel Client แสดงสถานะพร้อม
2. MCP Bridge แสดง Ready และจำนวน Tools มากกว่า 0
3. Serena แสดง Connected/Ready
4. หน้า Terminal ไม่มี Error ล่าสุดที่ยังไม่ได้แก้ไข

## 5. แก้ปัญหาเบื้องต้น

| อาการ | สิ่งที่ควรตรวจ |
|---|---|
| Dashboard เปิดไม่ได้ | ตรวจว่า `Start-Dashboard.bat` ทำงานอยู่ และพอร์ต `3211` ไม่ถูกโปรแกรมอื่นใช้ |
| ไม่มี Tunnel ID | ตรวจรูปแบบ `tunnel_...` และบันทึก ID จากหน้า OpenAI Tunnel settings |
| API Key ไม่ผ่าน | ตรวจว่า Key ถูกต้อง มีสิทธิ์ใช้งาน และบันทึกใหม่ในเครื่องนี้ |
| Tunnel ไม่เปิดพอร์ต | ตรวจอินเทอร์เน็ตและ `%APPDATA%\TunnelDashboard\tunnel-client.log` |
| Tunnel พร้อม แต่ Bridge ไม่ Ready | ตรวจ Terminal และ `%APPDATA%\TunnelDashboard\dashboard-events.jsonl` อย่า Restart ซ้ำทันที |
| Serena ไม่เชื่อมต่อ | ตรวจ uv, Serena executable และ Workspace path จาก Overview + Settings |
| เปลี่ยน Tunnel ID แล้วไม่เปลี่ยนการเชื่อมต่อ | กด Restart โดยตั้งใจหลังบันทึก ID ใหม่ |

## 6. ตำแหน่งข้อมูลสำคัญ

- Dashboard logs: `%APPDATA%\TunnelDashboard\`
- Tunnel Client profile: `%APPDATA%\tunnel-client\remote-mcp.yaml`
- API Key (เข้ารหัส): `%LOCALAPPDATA%\TunnelDashboard\api-key.dpapi`
- Serena executable: `%USERPROFILE%\.local\bin\serena.exe`
- uv executable: `%USERPROFILE%\.local\bin\uv.exe`

อย่าลบ Log หรือไฟล์ Backup เพื่อแก้ปัญหาโดยไม่ตรวจสอบก่อน เพราะอาจทำให้การวิเคราะห์สาเหตุย้อนหลังทำได้ยาก

## 7. ใช้งาน Multi-Tunnel

1. เปิด **Overview + Settings** แล้วเลื่อนมาที่ส่วน **Multi-Tunnel**
2. กรอกชื่อที่จำง่าย, Tunnel ID และ API Key ของ Tunnel ชุดใหม่ แล้วกด **เพิ่ม Tunnel**
3. Dashboard จะสร้าง Profile และ Credential ที่เข้ารหัสแยกกัน พร้อมเลือก Health Port ว่างให้อัตโนมัติในช่วง `25837–25936`
4. กด **เริ่ม Tunnel** บนการ์ดของรายการนั้น แล้วรอจนสถานะแสดง `Ready`
5. กด **หยุด Tunnel** บนการ์ดเดียวกันเพื่อหยุดเฉพาะ Instance นั้น ส่วน Tunnel อื่นจะไม่ถูกสั่งหยุด
6. Legacy Default จะแสดงเป็นรายการแรก และยังใช้ปุ่ม Start / Restart / Stop เดิมด้านบนได้ตามปกติ

หลังเริ่มสำเร็จ ระบบเปิด Auto Reconnect แยกต่อ Instance โดยตรวจ Health 3 ครั้งก่อนเริ่มกู้คืนและใช้ Backoff สูงสุด 12 ครั้ง หากพบการปฏิเสธสิทธิ์หรือ Rate Limit ระบบจะหยุดการลองซ้ำอัตโนมัติ

**ข้อควรทราบ:** การเพิ่ม Tunnel ไม่ได้เริ่มการเชื่อมต่อให้อัตโนมัติ ต้องกดเริ่มที่การ์ดของ Tunnel นั้นเอง การหยุดหรือเริ่มใหม่ต้องทำจากการ์ดให้ตรงกับ Tunnel ที่ต้องการ ส่วนการลบ Instance ยังไม่เปิดให้ทำจาก UI เพื่อป้องกันการลบ Log และ Credential โดยไม่ตั้งใจ

## 8. ตำแหน่งข้อมูล Multi-Tunnel

- Registry และข้อมูลของแต่ละ Instance: `%APPDATA%\\TunnelDashboard\\multi-tunnel\\` และ `%APPDATA%\\TunnelDashboard\\tunnels\\<instance-id>\\`
- Credential ที่เข้ารหัสแยกต่อ Instance: `%LOCALAPPDATA%\\TunnelDashboard\\tunnels\\<instance-id>\\credential.dpapi`
- Profile, PID, Tunnel log, Bridge status, Activity, Usage และ Session counter อยู่ในโฟลเดอร์ของ Instance นั้น
- Legacy Default ยังคงใช้ตำแหน่งเดิมตามหัวข้อ 6

ห้ามคัดลอก Credential หรือ Profile ที่ตั้งค่าแล้วไปยังเครื่องอื่น เพราะ DPAPI ผูกกับ Windows เครื่องนี้