<div align="center">

# Tunnel Dashboard (TD)

**A unified Windows dashboard for managing tunnels and AI tools.**

Control OpenAI Tunnel connections, manage multiple tunnel profiles, connect local tools through the Remote MCP Bridge, and manage Serena — all from one place.

[⬇️ Download Latest Release](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/latest) · [🚀 Quick Start](#-quick-start) · [✨ Features](#-features) · [🇹🇭 ภาษาไทย](#ภาษาไทย)

![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4?logo=windows&logoColor=white)
![Node.js 22](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)

</div>

---

## ✨ Overview

Tunnel Dashboard (TD) is a Windows application that brings OpenAI Tunnel management, the Remote MCP Bridge, and Serena tools together in one interface. It helps reduce context switching while making connection status, usage activity, and runtime logs easier to monitor.

TD is designed for users who want to connect local tools to AI systems and manage their tunnel environment from a single dashboard.

## 🚀 Features

| Feature | Description |
|---|---|
| **Tunnel Control** | View status, start, stop, and reconnect tunnel sessions. |
| **Multi-Tunnel** | Manage multiple tunnels with separate IDs, API keys, profiles, ports, and processes. |
| **Remote MCP Bridge** | Connect local tools and Serena through the Model Context Protocol (MCP). |
| **Serena Manager** | Install or update uv and Serena, and configure workspaces. |
| **Microsoft Edge** | Connect the Edge extension to inspect tabs, read pages, click elements, and enter text. |
| **Usage Monitor** | Track tool activity and estimated token usage. |
| **Live Log** | Follow tool activity and execution results in real time. |
| **Auto Reconnect / Watchdog** | Monitor connections and help recover them according to configured system conditions. |

## 🧭 Quick Start

### 1. Download and launch

1. Download the latest ZIP package from [GitHub Releases](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/latest).
2. Extract it to a folder of your choice.
3. Run `Start-Dashboard.bat`.
4. Open the dashboard at [http://127.0.0.1:3211/ui](http://127.0.0.1:3211/ui).

### 2. Configure your connection

1. Open **Overview + Settings**.
2. Enter your Tunnel ID and OpenAI API Key.
3. To use Serena, install uv and Serena, then configure your workspace.
4. Select **Start Tunnel** and verify the connection status.

> **Note:** The Portable Release includes Node.js and the Bridge dependencies. You do not need to install Node.js separately on the machine running the packaged application.

## 🔀 Multi-Tunnel Management

1. Open **Overview + Settings**.
2. Find the **Multi-Tunnel** section.
3. Enter a tunnel name, Tunnel ID, and API Key.
4. Select **Add Tunnel**.
5. Use the controls on each tunnel card to start or stop that tunnel.

Each tunnel keeps its own configuration and credentials. Stopping one tunnel does not stop the others.

## 🔐 Security and Data

- The dashboard listens on `127.0.0.1:3211` and is intended for local access.
- API Keys are protected with **Windows DPAPI** and are tied to the Windows account/machine context used to save them.
- Do not share API Keys, credentials, or configured tunnel profiles.
- Settings, usage history, and logs are stored in Windows user data folders, not in GitHub.
- When upgrading, do not delete these data folders:
  - `%APPDATA%\\TunnelDashboard`
  - `%APPDATA%\\tunnel-client`
  - `%LOCALAPPDATA%\\TunnelDashboard`

## 🛠️ Development

**Prerequisite:** Node.js 22 LTS, or another version supported by the project.

Install Bridge dependencies and start the service:

```powershell
npm ci --prefix remote-mcp-bridge
node server.mjs
```

Run the test suite:

```powershell
npm test
```

Build the Portable Release:

```powershell
powershell -ExecutionPolicy Bypass -File .\\scripts\\Build-Portable.ps1
```

Build the Windows Desktop installer (Tauri):

```powershell
powershell -ExecutionPolicy Bypass -File .\\scripts\\Build-Desktop.ps1
```

## 📚 Documentation

### Project overview
- [Architecture](ARCHITECTURE.md) — current components and runtime boundaries.
- [Roadmap](ROADMAP.md) — verified implementation and migration status.
- [Project Structure](docs/PROJECT-STRUCTURE.md)
- [Changelog](CHANGELOG.md)

### Development
- [Contributing](CONTRIBUTING.md)
- [Development Setup](docs/DEVELOPMENT.md)
- [Build Guide](docs/BUILD.md)
- [Testing Guide](docs/TESTING.md)
- [Release Guide](docs/RELEASE.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)

### Technical references
- [Blood Migration — Phase 0](docs/BLOOD-MIGRATION-PHASE0.md)
- [Blood Migration — Phase 1](docs/BLOOD-MIGRATION-PHASE1.md)
- [Blood Migration — Phase 2](docs/BLOOD-MIGRATION-PHASE2.md)
- [Windows Desktop Architecture](docs/DESKTOP-ARCHITECTURE.md)
- [Multi-Tunnel Architecture](docs/MULTI-TUNNEL-ARCHITECTURE.md)
- [Multi-Tunnel User Guide](docs/MULTI-TUNNEL-USER-GUIDE.md)
- [Tool Gateway Specification](docs/tool-gateway-spec.md)
- [Security Policy](SECURITY.md)

### AI context
- [TD Master Context](docs/TD_MASTER_CONTEXT.md)
- [Central AI Memory](docs/ai-memory/index.md)

## 🇹🇭 ภาษาไทย

**Tunnel Dashboard (TD)** คือแดชบอร์ดบน Windows สำหรับจัดการ OpenAI Tunnel, หลาย Tunnel, Remote MCP Bridge และ Serena พร้อมติดตามสถานะ การใช้งาน และ Log จากหน้าเดียว

### ความสามารถหลัก

- **Tunnel Control:** ดูสถานะ เริ่ม หยุด และเชื่อมต่อ Tunnel ใหม่
- **Multi-Tunnel:** จัดการหลาย Tunnel โดยแยก ID, API Key, Profile, Port และ Process
- **Remote MCP Bridge:** เชื่อมต่อเครื่องมือในเครื่องและ Serena ผ่าน MCP
- **Serena Manager:** ติดตั้งหรืออัปเดต uv และ Serena พร้อมกำหนด Workspace
- **Microsoft Edge:** เชื่อมต่อส่วนขยาย Edge เพื่อดูแท็บ อ่านหน้าเว็บ คลิก และกรอกข้อความ
- **Usage Monitor และ Live Log:** ติดตามกิจกรรมและผลการทำงานอย่างต่อเนื่อง
- **Auto Reconnect / Watchdog:** ตรวจสอบและช่วยกู้คืนการเชื่อมต่อตามเงื่อนไขของระบบ

### เริ่มต้นใช้งาน

1. ดาวน์โหลด ZIP รุ่นล่าสุดจาก [GitHub Releases](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/latest) แล้วแตกไฟล์
2. เปิด `Start-Dashboard.bat`
3. เข้า [http://127.0.0.1:3211/ui](http://127.0.0.1:3211/ui)
4. ไปที่ **Overview + Settings** กำหนด Tunnel ID และ OpenAI API Key
5. กด **Start Tunnel** แล้วตรวจสอบสถานะ

> **หมายเหตุ:** Portable Release รวม Node.js และ Bridge dependencies ไว้แล้ว ไม่จำเป็นต้องติดตั้ง Node.js แยก

### ความปลอดภัยและข้อมูล

- Dashboard เปิดให้เข้าถึงจากเครื่องนี้ผ่าน `127.0.0.1:3211`
- API Key ได้รับการปกป้องด้วย **Windows DPAPI**
- ข้อมูลตั้งค่า ประวัติ Usage และ Log เก็บไว้ในโฟลเดอร์ผู้ใช้ของ Windows ไม่ได้เก็บไว้ใน GitHub
- เมื่อติดตั้งเวอร์ชันใหม่ อย่าลบ `%APPDATA%\\TunnelDashboard`, `%APPDATA%\\tunnel-client` และ `%LOCALAPPDATA%\\TunnelDashboard`

### เอกสารภาษาไทย

- [คู่มือติดตั้งและใช้งาน](docs/MULTI-TUNNEL-USER-GUIDE.md)
- [โครงสร้างโปรเจกต์](docs/PROJECT-STRUCTURE.md)
- [สถาปัตยกรรม Windows Desktop](docs/DESKTOP-ARCHITECTURE.md)
- [รายละเอียด Multi-Tunnel](docs/MULTI-TUNNEL-ARCHITECTURE.md)

---

<div align="center">

**Tunnel Dashboard (TD)** · Windows x64

[Download the latest release](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/latest) · [Report an issue or share feedback](https://github.com/fluk1412114-afk/tunnel-dashboard/issues)

</div>