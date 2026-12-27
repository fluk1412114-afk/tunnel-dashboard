# Tunnel Dashboard (TD)

[![Latest Release](https://img.shields.io/github/v/release/fluk1412114-afk/tunnel-dashboard?label=latest%20release)](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D4)](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/latest)

**Tunnel Dashboard (TD)** is a Windows control center for managing an OpenAI Tunnel connection and its local **Remote MCP Bridge**, with integrated Serena workflows, screen streaming, Computer Use support, activity monitoring, and recovery controls.

TD brings the Dashboard, backend, Tunnel Client integration, and Bridge source together in one project. Its local web service is designed to listen on loopback rather than expose the Dashboard to the local network.

> **Current release: v0.5.6** — introduces the native Windows screen-capture pipeline, enabled by default with automatic fallback to the legacy capture path.

## Download

**Windows x64 — recommended:**

[Download Tunnel Dashboard v0.5.6 installer (.exe)](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/download/v0.5.6/Tunnel.Dashboard_0.5.6_x64-setup.exe)

[View all releases and release notes](https://github.com/fluk1412114-afk/tunnel-dashboard/releases)

The installer bundles the Node.js runtime, Dashboard backend, Remote MCP Bridge source, and Bridge dependencies. A separate Node.js installation is not required on the target PC. User credentials, Tunnel profiles, settings, and logs remain in the Windows user profile and are not included in the installer.

### Verify the installer

- File: `Tunnel.Dashboard_0.5.6_x64-setup.exe`
- SHA-256: `CFB9EBD35E037723E79551D6F18C5EDE90A4FDA93F568CE0B71085DCC1D669A0`

To calculate the checksum in PowerShell:

```powershell
Get-FileHash .\Tunnel.Dashboard_0.5.6_x64-setup.exe -Algorithm SHA256
```

## What TD provides

- **Tunnel management** — configure and monitor the local Tunnel Client connection.
- **Remote MCP Bridge** — integrated Bridge source and runtime dependencies, managed as part of the TD project.
- **Computer Use and screen streaming** — screen-frame capture and delivery for supported remote-control workflows.
- **Native Windows capture** — native capture worker and loopback IPC frame pipeline, with automatic fallback to legacy capture.
- **Serena integration** — coordinate the Serena process and workspace as part of the local workflow.
- **Multi-Tunnel support** — manage isolated Tunnel profiles and their associated runtime state.
- **Live Activity and logs** — inspect observed MCP tool activity, status, timing, and operational events.
- **Recovery safeguards** — health checks and guarded recovery behavior designed to avoid terminating unrelated processes or disrupting a live Tunnel unnecessarily.
- **Local credential protection** — store the API Key using Windows DPAPI rather than embedding it in the repository or release package.

## Install and first-time setup

1. Download and run the Windows x64 installer from the [v0.5.6 Release](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/tag/v0.5.6).
2. Complete the Windows installation wizard and launch **Tunnel Dashboard**.
3. Open **Overview + Settings**.
4. Create or obtain a Tunnel ID from [OpenAI Tunnel settings](https://platform.openai.com/settings/organization/tunnels), enter it in the Dashboard, and save.
5. Create an API Key from [OpenAI API Keys](https://platform.openai.com/api-keys), enter it in the Dashboard, and save.
6. Select **Start Tunnel** and confirm that the Dashboard reports the expected connection status.

Use a separate API Key and Tunnel configuration for each device. Do not copy DPAPI credential files or a populated Tunnel profile between PCs. Keep the application installed at a stable path if you use scheduled startup tasks.

## Updating

1. Stop or intentionally disconnect an active Tunnel session if required by your workflow.
2. Close the Dashboard before running the new installer.
3. Install the newer release using its Windows installer.
4. Launch TD and verify the Dashboard and Tunnel status.

The desktop installer updates application resources. It is designed to preserve the existing per-user credentials, Tunnel profiles, Multi-Tunnel registry, Serena settings, usage history, and logs. Do not manually delete the TD folders under `%APPDATA%` or `%LOCALAPPDATA%` when updating.

## Architecture

```text
Tunnel Dashboard UI
        |
        v
Local Dashboard backend (127.0.0.1:3211)
        |
        +---- Tunnel Client
        |        |
        |        v
        |    Remote MCP Bridge (stdio MCP process)
        |        |
        |        v
        |    Serena / upstream MCP services
        |
        +---- Screen capture and streaming pipeline
        |
        +---- Settings, activity, usage, and logs
```

Key repository areas:

| Path | Purpose |
|---|---|
| `server.mjs` | Local Dashboard server and API |
| `remote-mcp-bridge/` | Remote MCP Bridge source, launcher, and dependencies |
| `apps/desktop/` | Tauri 2 desktop application and frontend shell |
| `scripts/` | Build, validation, startup, and watchdog scripts |
| `docs/` | Architecture, context and user documentation |
| `tests/` | Backend regression tests |
| `docs/CHANGELOG.md` | Version history |

The desktop application reuses the established Node.js backend and per-user data locations instead of maintaining a second implementation of Tunnel and Bridge management. See [Desktop architecture](docs/DESKTOP-ARCHITECTURE.md) for startup, packaging, and data-compatibility details.

## Local data and security

- The Dashboard web service listens on `127.0.0.1:3211`; it is not intended to be exposed directly to the LAN.
- The API Key is protected with Windows DPAPI and stored under `%LOCALAPPDATA%\TunnelDashboard\api-key.dpapi`.
- Tunnel ID and the local Bridge command are stored in the per-user Tunnel Client profile under `%APPDATA%\tunnel-client\remote-mcp.yaml`.
- Usage and activity data are stored locally under `%APPDATA%\TunnelDashboard`.
- The full API Key is not returned to the browser or written to Dashboard activity logs.
- Do not commit or share API keys, `.env` files, DPAPI credential files, or populated Tunnel profiles.

## Build from source

Building the Windows desktop installer requires a Windows development machine with Node.js/npm, Rust/Cargo, and the Windows C++ build tools required by Tauri.

```powershell
# Build the Windows desktop installer
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\Build-Desktop.ps1

# Run the desktop validation suite
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\Validate-Desktop.ps1

# Run the root Node.js tests
npm test
```

The portable package can be assembled separately with:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\Build-Portable.ps1
```

The desktop installer bundles the Node.js 22 LTS runtime and Bridge dependencies for the target PC. A source checkout requires the development dependencies and build tools described above.

## Documentation

- [Desktop architecture](docs/DESKTOP-ARCHITECTURE.md)
- [Multi-Tunnel user guide](docs/MULTI-TUNNEL-USER-GUIDE.md)
- [Multi-Tunnel architecture](docs/MULTI-TUNNEL-ARCHITECTURE.md)
- [Project structure](docs/PROJECT-STRUCTURE.md)
- [Master context](docs/TD_MASTER_CONTEXT.md)
- [Dependency map](docs/DEPENDENCY-MAP.md)
- [Changelog](docs/CHANGELOG.md)

## AI-assisted development

The repository includes the Ponytail development skill at `.agents/skills/ponytail/SKILL.md`. AI collaborators should read the project instructions and relevant skill guidance before making code changes. Slash-command support (such as `/ponytail`) depends on the AI host; the skill file is the source of truth.

## Project status

TD is developed and packaged for **Windows x64**. Features and operational behavior can change between releases; consult the [latest release notes](https://github.com/fluk1412114-afk/tunnel-dashboard/releases/latest) and the documentation above before upgrading or automating deployment.

