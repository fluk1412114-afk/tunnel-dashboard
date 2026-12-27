---
name: td-source-audit
description: ตรวจสอบ Source Code ของ Tunnel Dashboard โดยเลือกตำแหน่งไฟล์จริงที่ควรส่งให้ AI ตรวจโค้ด พร้อมตัด dependencies, build artifacts, Git history, backups และไฟล์ที่ไม่เกี่ยวข้องออก
---

# TD Source Audit — ตำแหน่งไฟล์ที่ต้องตรวจ

ใช้สกิลนี้เมื่อผู้ใช้ต้องการให้ AI ตรวจสอบโค้ด, audit, review, debug, วิเคราะห์สถาปัตยกรรม หรือเตรียมชุดไฟล์ของ Tunnel Dashboard (TD) เพื่อส่งให้ AI อื่นตรวจ

## เป้าหมาย
ตรวจเฉพาะโค้ดที่ TD พัฒนาหรือปรับแต่งเอง ไม่เหมารวมทุกไฟล์ในโฟลเดอร์โปรเจกต์ และไม่ส่ง dependencies หรือไฟล์ผลลัพธ์จากการ build ไปปะปนกับ source code

## 1. ตำแหน่งหลักที่ต้องตรวจ

อ้างอิงโครงสร้างปัจจุบันจาก root `tunnel-dashboard-main/`

### Dashboard UI และ Backend — สำคัญสูงสุด
- `index.html` — Dashboard หลัก รวม UI, styles และ client-side logic
- `server.mjs` — Backend/API หลัก
- `multi-tunnel.mjs` — ระบบจัดการหลาย Tunnel
- `ai-collaboration.mjs` — AI collaboration
- `claude-bridge-supervisor.mjs` — ดูแล Claude bridge
- `incremental-jsonl.mjs` — ประมวลผล JSONL แบบ incremental

### Remote MCP Bridge — สำคัญสูงสุดเมื่อเกี่ยวกับ MCP/Tools/Browser
ตรวจ source ที่พัฒนาเองใน `remote-mcp-bridge/`:
- `index.mjs`
- `activity-log.mjs`
- `claude-http.mjs`
- `claude-stdio-proxy.mjs`
- `desktop.ps1`
- `edge-browser.mjs`
- `skills.mjs`
- `tasks.mjs`
- `upstreams.mjs`
- `smoke-test.mjs`
- `edge-extension/manifest.json`
- `edge-extension/popup.html`
- `edge-extension/popup.js`
- `edge-extension/service-worker.js`
เมื่อเกี่ยวกับ MCP, Browser Extension หรือ Tool routing ให้อ่าน README และ package.json ของ bridge ประกอบด้วย

### Desktop App — ตรวจเมื่อเกี่ยวข้องกับ Desktop/Tauri
- `apps/desktop/src/main.ts`
- `apps/desktop/src/style.css`
- `apps/desktop/src-tauri/` — Rust source, capabilities และ config ที่เกี่ยวข้อง
- `apps/desktop/package.json`
- `apps/desktop/vite.config.ts`
- `apps/desktop/tsconfig.json`
ห้ามนับ `apps/desktop/dist/` หรือ `apps/desktop/node_modules/` เป็น source

### Startup, Build และ Windows Integration
ตรวจเมื่อเกี่ยวข้องกับการติดตั้ง เปิด/ปิดโปรแกรม tray, auto-start หรือ packaging:
- `Start-Dashboard.bat`
- `Restart-Dashboard.bat`
- `scripts/Start-Dashboard.ps1`
- `scripts/Restart-Dashboard.ps1`
- `scripts/AutoStart-Dashboard.ps1`
- `scripts/Install-AutoStartup.ps1`
- `scripts/Uninstall-AutoStartup.ps1`
- `scripts/TunnelDashboard-Tray.ps1`
- `scripts/Watch-Dashboard.ps1`
- `scripts/Watch-Dashboard-Loop.ps1`
- `scripts/Build-Desktop.ps1`
- `scripts/Build-Portable.ps1`
- `scripts/Validate-Desktop.ps1`

## 2. Tests ที่ควรตรวจควบคู่
- `tests/ai-collaboration.test.mjs`
- `tests/ai-settings.test.mjs`
- `tests/incremental-jsonl.test.mjs`
- `tests/live-reasoning.test.mjs`
- `tests/log-rotation.test.mjs`
- `tests/multi-tunnel.test.mjs`
- `remote-mcp-bridge/smoke-test.mjs`
ตรวจ test ที่ตรงกับส่วนที่แก้ และใช้ผลทดสอบยืนยันข้อสรุป

## 3. เอกสารประกอบ
เลือกอ่านตามขอบเขตงาน:
- `AGENTS.md` — กติกาการทำงานใน repository
- `README.md` — วิธีใช้งานและภาพรวม
- `docs/TD_MASTER_CONTEXT.md` — บริบทและสถาปัตยกรรม TD
- `docs/DEPENDENCY-MAP.md` — ความสัมพันธ์ระหว่างโมดูล
- `remote-mcp-bridge/README.md` — ขอบเขต MCP Bridge
เอกสารใช้เป็นบริบท ไม่ให้นับรวมเป็น source code

## 4. สิ่งที่ห้ามส่งเป็นชุดตรวจ Source Code ปกติ
ตัดออก เว้นแต่ผู้ใช้ร้องขอให้ตรวจสิ่งเหล่านี้โดยตรง:
- ทุก `node_modules/` — dependencies ภายนอก
- ทุก `.git/` — Git objects และประวัติ commit
- `dist/`, `build/`, `.next/`, `coverage/` — build/test artifacts
- `apps/desktop/src-tauri/target/` — Rust build output
- `_archive/` — ไฟล์เก็บถาวร
- `*.bak`, `*.old`, `*.tmp` — backup/temp
- `logs/` — runtime logs (ยกเว้นตรวจปัญหาจาก log)
- `screenshots/` — ภาพประกอบ (ยกเว้นตรวจ UI/visual regression)
- `releases/`, `.desktop-build/`, `.portable-build/` — package/release output
- ฟอนต์ รูปภาพ วิดีโอ และ binary ที่ไม่จำเป็น
ข้อยกเว้น: `package.json`, lockfiles และ config ส่งได้เมื่อเกี่ยวกับ dependency/version หรือ reproducible build แต่ไม่ถือเป็น source code หลัก

## 5. วิธีเลือกขอบเขตตรวจ
1. ระบุอาการหรือระบบที่ต้องตรวจให้ชัด
2. เริ่มจาก entry point และโมดูลที่รับผิดชอบโดยตรง
3. ไล่ imports, function calls, API routes, events และ data flow ไปยังไฟล์ที่เกี่ยวข้อง
4. ตรวจ tests และ config ของส่วนดังกล่าว
5. ขยายไปโมดูลข้างเคียงเมื่อพบ dependency จริง ห้ามส่งทั้ง repository โดยไม่จำเป็น
6. หากเป็น full audit ให้ตรวจทุกกลุ่มในหัวข้อ 1–3 โดยคง exclusions ในหัวข้อ 4
7. ก่อนส่งไฟล์ออกนอกเครื่อง ให้ตรวจ secrets, tokens, cookies, credentials, private URLs และข้อมูลผู้ใช้ แล้ว redact ก่อนเสมอ

## 6. ข้อควรระวังจากโครงสร้าง TD
- `index.html` เป็นไฟล์หลักขนาดใหญ่ที่รวม logic ฝั่งเว็บ ห้ามมองข้ามเพียงเพราะไม่มี frontend `src/` ที่ root
- Desktop app แยก source อยู่ที่ `apps/desktop/src/` และ `apps/desktop/src-tauri/`
- MCP bridge เป็น subsystem แยกที่ `remote-mcp-bridge/`
- ตรวจทั้ง root scripts และ `scripts/` เมื่อวิเคราะห์ lifecycle
- ห้ามอนุมานว่าไฟล์ใด generated หรือ unused จากชื่ออย่างเดียว ให้ตรวจการอ้างอิงก่อน


## 7. File-selection workflow for TD coding tasks

Use this file-selection approach for code-related tasks when working in TD, including bug fixes, features, UI changes, MCP, Desktop, startup, performance, tests, refactors and preparing context for another AI.

1. Understand which subsystem and behavior the task concerns.
2. Search for the exact route, function, selector, event, error or UI text before opening files.
3. Read the smallest useful source range first. Follow real imports, callers, callees, API/IPC contracts, shared state and data flow.
4. Add tests, fixtures, configuration and adjacent modules only when the call chain or behavior requires them.
5. Avoid rereading the same file without a reason. When handing work to another AI, prepare a concise file manifest with each path, why it is needed, its dependencies and what is intentionally excluded.
6. Expand the scope whenever evidence shows another module can affect the result. Never sacrifice correctness or security for token savings.
7. For delegation to another AI, send only the selected file set plus a manifest containing path, reason, dependencies, exclusions and known gaps. Redact secrets and private data first.

### Task profiles
- Dashboard UI: begin with index.html; inspect server.mjs only for relevant API, SSE or WebSocket behavior.
- Backend/API: begin with server.mjs, then follow the exact route and call chain into multi-tunnel.mjs, ai-collaboration.mjs, claude-bridge-supervisor.mjs or incremental-jsonl.mjs as applicable.
- MCP/Browser: begin with remote-mcp-bridge/index.mjs; follow tool registration and routing into only the required bridge modules and extension files.
- Desktop: begin with apps/desktop/src and inspect src-tauri only for the relevant Rust command, permission or configuration.
- Startup/Windows: inspect the relevant root BAT/PowerShell entrypoint and follow scripts it invokes.
- Tests: begin with the failing test and the source it calls; include fixtures/helpers only when used.
- Performance: begin with the measured hot path or reproduction; do not broad-refactor based on guesses.

### Context tiers
Tier 1: task criteria and exact source/test. Tier 2: direct callers/callees and contracts. Tier 3: adjacent modules, docs and package/config. Tier 4: unrelated subsystems — do not read without evidence.

Search before read, prefer focused ranges over whole large files, avoid duplicate context, and exclude node_modules, .git, build output, archives, runtime data and unrelated binary assets by default. Do not use a fixed token budget that causes incomplete impact analysis.