# Tunnel Dashboard (TD) ? project structure

## One project root

The project root is D:\WATIT\Downloads\tunnel-dashboard-main. The folder name is intentionally kept stable because the live Tunnel profile, Windows startup tasks, and Serena project configuration refer to this path. The product/project name shown to users is **Tunnel Dashboard (TD)**.

## Components

| Component | Location | Responsibility |
|---|---|---|
| Dashboard UI | index.html | Browser interface, status, settings, usage, and live logs |
| Dashboard API / coordinator | server.mjs | Local HTTP API, Tunnel lifecycle, health, logs, and Bridge configuration |
| Remote MCP Bridge | remote-mcp-bridge/ | Internal MCP server, native tools, upstream aggregation, and bundled Tunnel Client assets |
| Serena upstream | Local user installation | Project-aware coding tools launched by the Bridge over stdio |
| Windows Desktop app | apps/desktop/ | Tauri shell, single-instance guard, bundled Node.js backend startup, and WebView host for the existing Dashboard UI |
| Scripts and docs | scripts/, docs/ | Startup, packaging, maintenance, and architecture documentation |

## Repository layout

| Folder | Purpose |
|---|---|
| `apps/` | Windows Desktop app source and Tauri shell |
| `docs/` | Architecture, context, changelog and project documentation |
| `tests/` | Backend regression tests run by `npm test` |
| `remote-mcp-bridge/` | Bridge runtime source, lockfile, vendor assets, and dependencies |
| `scripts/` | Supported startup, watchdog, packaging, and installation scripts |
| `.agents/skills/` | Project-integrated agent skills and their references |
| `.serena/` | Local Serena cache and project memories; machine-local state |
| `.portable-build/`, `.desktop-build/`, `dist/` | Generated build output; not source files |
| `logs/` | Local build and diagnostic logs |
| `releases/` | Packaged installers and release artifacts |
| `_maintenance/backups/` | Historical source backups, preserving their original relative paths; not runtime inputs |

Keep the root limited to active entry points and project metadata. Tests live in `tests/`, docs in `docs/`, and historical copies under `_maintenance/backups/`; never run files from `_maintenance/` during normal startup.
## Runtime relationship

server.mjs serves the Dashboard and coordinates the local Tunnel Client. The Tunnel Client launches the configured Node.js executable with remote-mcp-bridge/index.mjs as its argument; the Bridge runs as a separate stdio MCP process and starts/aggregates the local Serena upstream. This process separation is required by the MCP stdio transport; it does not mean these are separate user-facing projects.

Keep `remote-mcp-bridge/` as an internal module with its own package.json and lockfile. Do not flatten its files into the project root or launch a second copy manually while the Tunnel Client owns the Bridge process. The Windows Desktop installer bundles this module and the portable Node.js runtime as application resources; user data remains in AppData.

## Data and safety boundaries

Credentials, Tunnel profiles, usage counters, and operational logs stay in the Windows user profile under AppData/LocalAppData. They are not part of the project source. A folder relocation must be treated as a coordinated migration and verified against the Tunnel profile, scheduled tasks, Serena configuration, and all launch scripts.

