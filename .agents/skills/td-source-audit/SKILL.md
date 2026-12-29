---
name: td-source-audit
description: ตรวจสอบและเลือก Source Code ของ Tunnel Dashboard (TD) ตามโครงสร้างปัจจุบัน ไล่ dependency/data flow จากหลักฐานจริง และแยก source ออกจาก generated artifacts กับ runtime data
---

# TD Source Audit

ใช้เมื่อทำ audit, code review, debugging, refactor, testing, architecture analysis หรือเตรียม context/file manifest ให้ AI อื่นทำงานกับ TD

## หลักการ
- เริ่มจาก behavior และ entry point ที่เกี่ยวข้อง แล้วไล่ imports, callers/callees, routes, events, IPC, shared state และ data flow ตามหลักฐานจริง
- ยืนยัน repository root, branch และ current structure ก่อนอ้าง path; รายการ path ในเอกสารนี้เป็น starting points ไม่ใช่ inventory ที่รับประกันว่าครบ
- ตรวจ canonical source ก่อนแก้ ห้ามถือ packaged/generated copy เป็น source of truth โดยอัตโนมัติ
- อ่าน AGENTS.md และเอกสารสถาปัตยกรรมที่เกี่ยวข้อง; เมื่อ docs ขัดกับ implementation ให้บันทึกความขัดแย้งและตรวจ tests/build scripts
- ตรวจ git status ก่อน/หลังงาน รักษา tracked changes, untracked files, local config และ user data ห้ามลบหรือ revert สิ่งที่ไม่เกี่ยวข้อง
- ห้ามเดาว่าไฟล์ unused/generated/obsolete จากชื่ออย่างเดียว

## 1. สำรวจ Repository
1. ยืนยัน root และ branch
2. อ่าน AGENTS.md และคำแนะนำของโฟลเดอร์ที่เกี่ยวข้อง
3. ตรวจ git status --short และบันทึก local modifications/untracked files
4. ค้นโครงสร้างจริงก่อนใช้ path ใด
5. ใช้ docs/TD_MASTER_CONTEXT.md, docs/PROJECT-STRUCTURE.md, docs/DEPENDENCY-MAP.md และ docs/DESKTOP-ARCHITECTURE.md เป็นแผนที่เมื่อมีอยู่

## 2. แผนที่ระบบ

### Dashboard / Backend
- index.html — Dashboard UI, styles และ client logic ที่ยังอยู่ในไฟล์
- server.mjs — main backend HTTP/UI server, routes และ runtime integrations
- multi-tunnel.mjs — multi-tunnel behavior
- ai-collaboration.mjs — AI collaboration
- claude-bridge-supervisor.mjs — bridge supervision/lifecycle
- incremental-jsonl.mjs — incremental JSONL processing

ตรวจ entry point และ call chain จริง ไม่สมมติว่า frontend/backend แยกตามโครงสร้างมาตรฐาน

### Remote MCP Bridge
เริ่มจาก remote-mcp-bridge/ เมื่อเกี่ยวกับ MCP, tool registration, upstream, gateway/proxy, approval, tasks หรือ computer control ค้นไฟล์จริง โดยจุดเริ่มต้นที่อาจเกี่ยวข้อง ได้แก่:
- index.mjs — composition, tool registration/wrappers และ routing
- safety-gate.mjs — approval/safety gate (ยืนยันว่ามีใน revision นี้)
- tasks.mjs — task runtime/safety stop
- upstreams.mjs — upstream integration
- claude-http.mjs และ claude-stdio-proxy.mjs — HTTP/STDIO paths
- activity-log.mjs — activity/audit logging
- skills.mjs — skill integration
- smoke-test.mjs, README, package manifest, tests และ config

ไล่ lifecycle ตามงาน: discovery/registration → schema → wrapper → safety/approval → upstream/action → result/error → logging. Tool listing ไม่ได้พิสูจน์ว่า execution path ใช้งานได้

### Approval / Safety / Security
ตรวจ implementation และ tests ของ:
- approval request และ binding กับ action, params, target, context
- state transitions, expiry, revoke และ one-time consumption
- token forwarding ไป protected wrapper, replay prevention
- take-control, emergency stop, interruption และ task safety stop
- audit log และ error paths

อย่าสมมติว่า token เท่ากับ user consent; ตรวจ confirmation boundary จริง ตรวจ pending/expired/revoked/replayed/mismatched token ต้องไม่ execute protected action และแยก authorization ออกจาก runtime ownership ห้าม bypass safety gate หรือปรับลด risk เพื่อให้ test ผ่าน

### Computer Use / Native Capture / Vision
ค้น implementation ปัจจุบันของ control owner, take-control, emergency stop, physical input guard, screen capture/stream start-stop, native Windows worker, IPC, vision gateway, session/permission, recovery และ cleanup. แยก endpoint-ready ออกจาก stream-running; ตรวจ runtime state จริง และพิจารณา CPU/GPU, memory, frame rate และ resource cleanup

### Desktop / Tauri
- apps/desktop/src/ — frontend source
- apps/desktop/src-tauri/src/main.rs — Tauri/Rust entry ตามโครงสร้างปัจจุบัน
- apps/desktop/src-tauri/ — Rust commands, IPC, capabilities, permissions และ config
- package.json, Vite/TypeScript/Tauri config และ build scripts ตามขอบเขต
- apps/desktop/src-tauri/resources/backend — packaged backend mirror; ใช้ตรวจ packaging/build drift เท่านั้น ไม่ถือเป็น canonical source โดยอัตโนมัติ

แยก frontend source, Rust source, generated output และ packaged resources โดยตรวจ build scripts เพื่อยืนยันความสัมพันธ์

### AI / Project Memory / Handoff
ค้น implementation ที่อ่าน/เขียน memory, AI reasoning/activity, collaboration, handoff, task state, skills และ integration boundaries. เอกสารที่ควรเริ่มเมื่อเกี่ยวข้อง:
- docs/ai-memory/index.md
- docs/ai-memory/architecture.md
- docs/ai-memory/components.md
- docs/ai-memory/design-decisions.md
- docs/ai-memory/integrations.md
- docs/ai-memory/known-issues.md
- docs/ai-memory/change-history.md

แยก source of truth, generated summary, runtime state และ historical notes; อย่าให้ข้อมูลเก่ามีอำนาจเหนือ implementation ปัจจุบัน

### Integrations / Startup / Packaging
ตรวจเฉพาะ integrations ที่ call chain ใช้จริง เช่น Google Drive, LSP/Serena, skills engine, MCP upstreams, browser/desktop และ task runtime. แยก TD source, external service/executable, config, credentials references และ runtime data. สำหรับ startup ให้ไล่ launcher → scripts → process lifecycle → build/package inputs/outputs จากไฟล์ที่มีจริง

## 3. Documentation
เลือกอ่านตาม scope:
- AGENTS.md, README.md
- docs/TD_MASTER_CONTEXT.md — architecture, security/privacy, handoff, source-of-truth
- docs/PROJECT-STRUCTURE.md — repository layout/subsystem relationships
- docs/DEPENDENCY-MAP.md — dependencies/boundaries
- docs/DESKTOP-ARCHITECTURE.md — desktop lifecycle/build
- docs/ai-memory/ — memory architecture/history
- subsystem README, package/config และ build scripts

Docs เป็นบริบท ไม่ใช่หลักฐาน implementation หากไม่ตรงกันให้บันทึก discrepancy และตรวจ source/tests

## 4. Tests และ Verification
ค้น test files จาก repository ปัจจุบัน อย่าพึ่งรายชื่อ hard-coded. เลือก unit/integration/API/IPC/MCP registration+execution/approval negative tests/replay+revoke/native lifecycle/desktop build tests ตาม impact. รัน full suite เมื่อ scope กว้างหรือกระทบ shared runtime

รายงานแยก: ผ่านจริง, ไม่ได้รัน, blocked พร้อมเหตุผล และ environment limitations (เช่น port conflict, upstream/hardware/session ไม่พร้อม). ห้ามเรียก unit/smoke test ว่า E2E และห้ามอ้าง HTTP gateway/proxy/native UI path ผ่านถ้าไม่ได้ทดสอบ path นั้นจริง

## 5. Exclusions โดยปริยาย
ไม่รวม เว้นแต่ผู้ใช้ร้องขอหรือมีหลักฐานว่าเกี่ยวข้อง:
- node_modules/, dependency caches, .git/
- dist/, build/, .next/, coverage/, apps/desktop/src-tauri/target/
- generated/packaged copies (ยกเว้นตรวจ build/packaging drift)
- _archive/, backups, *.bak, *.old, *.tmp
- runtime logs, databases, sessions, caches และ user data
- binaries/media/screenshots ที่ไม่เกี่ยวข้องกับงาน

อนุญาต package manifests, lockfiles, build config และ generated schema เมื่อจำเป็นต่อ dependency, reproducible build หรือ source-generation analysis

ห้ามอ่านหรือส่ง secret values, credentials, tokens, cookies, private keys หรือข้อมูลส่วนบุคคลเพื่อ audit ปกติ; ก่อนส่งไฟล์ออกนอกเครื่องให้ตรวจและ redact secrets/private URLs/user data

## 6. File-selection Workflow
1. ระบุ behavior ที่ต้องพิสูจน์/แก้
2. ค้น exact symbol, route, tool name, selector, event, error หรือ test ก่อนเปิดไฟล์
3. อ่าน entry point และ focused ranges
4. ไล่ imports/callers/callees, shared state, API/IPC contract, event/data flow และ side effects
5. เพิ่ม config/tests/fixtures/docs ตาม dependency จริง
6. ขยาย scope เมื่อพบ shared state หรือ dependency ที่มีผล
7. ตรวจ canonical source เทียบ generated/packaged copies
8. ตรวจ git status/diff ก่อนและหลัง รักษาการเปลี่ยนแปลงเดิม
9. สำหรับ handoff ให้ทำ manifest: path, เหตุผล, dependency, exclusions, assumptions และ known gaps

Task profiles:
- UI: index.html; server.mjs เมื่อมี API/SSE/WebSocket
- Backend/API: route ใน server.mjs แล้วตาม service/module ที่เรียก
- MCP: bridge composition → schema/wrapper → safety → upstream → result/logging
- Approval: request → user confirmation boundary → consume → protected action → revoke/replay/logging
- Computer Use: ownership → IPC/worker → capture/vision → stop/cleanup
- Desktop: UI component หรือ Rust command → IPC/capabilities/config
- AI memory: memory index/architecture → implementation ที่อ่าน/เขียน state
- Startup: launcher → scripts → process lifecycle → packaging
- Tests: failing test → implementation → fixtures/helpers
- Performance: measured hot path/reproduction → profiling/evidence; ห้าม broad-refactor จากการคาดเดา

Context tiers:
- Tier 1: criteria, exact source, relevant/failing test
- Tier 2: direct callers/callees, shared state, API/IPC contracts
- Tier 3: adjacent modules, config, build scripts, subsystem docs
- Tier 4: unrelated subsystems; ไม่อ่านหากไม่มีหลักฐานเชื่อมโยง

ใช้ focused ranges, หลีกเลี่ยงการอ่านซ้ำ และอย่ากำหนด token budget จน impact analysis ไม่ครบ

## 7. Audit Report
เมื่อผู้ใช้ขอ audit/review ให้รายงาน:
1. Scope — subsystem/files ที่ตรวจจริง
2. Findings — severity พร้อม path และ symbol/line เมื่อหาได้
3. Evidence — call chain, tests, runtime observation หรือ reproduction
4. Impact — behavior, security, data, performance หรือ compatibility
5. Gaps — สิ่งที่ยังไม่ได้ตรวจ/ทดสอบและเหตุผล
6. Recommended changes — แยกข้อเสนอจากสิ่งที่แก้จริง
7. Verification — คำสั่ง/ชุดทดสอบและผลจริง

ห้ามรายงานข้อสันนิษฐานเป็น finding ที่ยืนยันแล้ว หรือกล่าวว่า “ตรวจทั้งหมด” หากตรวจเพียงบางไฟล์/path
