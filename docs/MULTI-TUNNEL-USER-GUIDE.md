# คู่มือการใช้งานและสถานะ Multi-Tunnel

> เอกสารนี้เป็นคู่มืออ้างอิงการใช้งานหลังติดตั้ง และอธิบายขอบเขต Single Tunnel/Multi-Tunnel ไม่ใช่คู่มือติดตั้งครั้งแรก

**เริ่มติดตั้งจากศูนย์:** อ่าน [คู่มือติดตั้งและใช้งานภาษาไทย](INSTALL-AND-USER-GUIDE-TH.md) ซึ่งเรียงลำดับดาวน์โหลด, ติดตั้ง Node.js, เปิด Dashboard, ตั้งค่า Tunnel/API Key, เตรียม uv/Serena และเริ่ม Tunnel ไว้ครบแล้ว

## 1. ส่วนต่าง ๆ ใน Dashboard

- **Usage Monitor + Terminal:** ดูการใช้ทรัพยากร/Usage และกิจกรรม MCP Tools แบบเรียลไทม์ รวมถึงสถานะและข้อผิดพลาดล่าสุด
- **Overview + Settings:** ดูสถานะ Tunnel, Bridge และ Serena; ตั้งค่า Tunnel ID/API Key; จัดการ uv และ Serena; สั่งเริ่ม หยุด หรือเริ่ม Tunnel ใหม่

## 2. การเริ่มและหยุดใช้งาน

1. เปิด `Start-Dashboard.bat` เพื่อเริ่ม Dashboard
2. ตรวจ Tunnel ID และ API Key ใน Overview + Settings ว่าบันทึกไว้แล้ว
3. กด **เริ่มทำงาน (Start Tunnel)** และรอจน Tunnel, Bridge และ Serena พร้อม
4. กด **หยุด (Stop)** เมื่อต้องการหยุด Tunnel และปิด Auto Reconnect
5. ใช้ **Restart Tunnel** เฉพาะเมื่อต้องการสร้าง Tunnel session ใหม่ เช่น หลังเปลี่ยน Tunnel ID

Auto Reconnect จะตรวจสุขภาพและพยายามเชื่อมต่อใหม่ตามนโยบายของ Dashboard เมื่อ Tunnel listener หายไป หาก Tunnel ยังเปิดพอร์ตอยู่แต่ Bridge/Serena ยังไม่พร้อม Dashboard จะรักษา session ที่ยังทำงานอยู่ไว้ก่อน อย่ากด Restart ซ้ำเพียงเพราะสถานะกำลังเริ่มต้น

## 3. ตรวจสอบสถานะพร้อมใช้งาน

- Tunnel Client แสดง Connected/พร้อมใช้งาน
- Bridge แสดง Ready
- Serena upstream แสดง Connected และมี Tools มากกว่า 0
- Terminal ไม่มี Error ล่าสุดที่ยังไม่ได้แก้ไข

## 4. แก้ปัญหาเบื้องต้น

| อาการ | สิ่งที่ควรตรวจ |
|---|---|
| Dashboard เปิดไม่ได้ | ตรวจว่า `Start-Dashboard.bat` ทำงานอยู่ และพอร์ต `3211` ไม่ถูกโปรแกรมอื่นใช้ |
| ไม่มี Tunnel ID | ตรวจ ID จาก OpenAI Tunnel settings และบันทึกใหม่ |
| API Key ไม่ผ่าน | ตรวจ Key และสิทธิ์ แล้วบันทึก Key ใหม่ในเครื่องนี้ |
| Tunnel ไม่เปิดพอร์ต | ตรวจอินเทอร์เน็ตและ `%APPDATA%\\TunnelDashboard\\tunnel-client.log` |
| Tunnel พร้อม แต่ Bridge ไม่ Ready | ตรวจ Terminal และ `%APPDATA%\\TunnelDashboard\\dashboard-events.jsonl` อย่า Restart ซ้ำทันที |
| Serena ไม่เชื่อมต่อ | ตรวจ uv, Serena executable และ Workspace path จาก Overview + Settings |

## 5. ตำแหน่งข้อมูลสำคัญ

- Dashboard logs และ Activity: `%APPDATA%\\TunnelDashboard\\`
- Tunnel Client profile: `%APPDATA%\\tunnel-client\\remote-mcp.yaml`
- API Key (เข้ารหัส): `%LOCALAPPDATA%\\TunnelDashboard\\api-key.dpapi`
- Serena executable: `%USERPROFILE%\\.local\\bin\\serena.exe`
- uv executable: `%USERPROFILE%\\.local\\bin\\uv.exe`

อย่าเผยแพร่ API Key, DPAPI credential, Tunnel profile หรือ Log ลง Repository และอย่าลบ Log/Backup เพื่อแก้ปัญหาโดยไม่ตรวจสอบก่อน

## 6. ขอบเขต Single Tunnel และ Multi-Tunnel

รุ่นปัจจุบันจัดการ Tunnel ได้ครั้งละหนึ่งชุด:

- มี Tunnel ID/Profile ที่ใช้งานหนึ่งชุด
- ใช้ Tunnel Client/Bridge session เดียว
- การเปลี่ยน Tunnel ID คือการแก้ค่าของ Tunnel ชุดเดิม ไม่ใช่การเพิ่ม Tunnel ที่ทำงานพร้อมกัน
- Usage, Activity และ Context เป็นข้อมูล runtime ของชุดที่กำลังทำงาน

Multi-Tunnel ยังเป็นแผนสถาปัตยกรรม ไม่ใช่ฟีเจอร์ที่เปิดใช้งานแล้ว การรองรับหลาย Tunnel ต้องแยก Config, Port, Process, Bridge state, Credential reference และ Log ต่อ instance รวมถึงทดสอบการทำงานพร้อมกันก่อนประกาศใช้งาน

ดูรายละเอียดการออกแบบได้ที่ [Multi-Tunnel architecture and delivery plan](MULTI-TUNNEL-ARCHITECTURE.md).
