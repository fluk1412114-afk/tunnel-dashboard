# Tunnel Dashboard (TD) ? project structure

## One project root

The project root is D:\WATIT\Downloads\Tunnel Dashboard (TD). Use this path when referring to the TD source repository. The product/project name shown to users is **Tunnel Dashboard (TD)**.

## Central project memory

Shared Markdown store: `docs/ai-memory/`. Use one store for all agents. No database or Docker is required.

| File | Purpose |
|---|---|
| `index.md` | Links to all memory documents |
| `architecture.md` | Current component relationships |
| `design-decisions.md` | Decisions, rationale, approval status and date |
| `change-history.md` | Chronological record of changes |
| `components.md` | Component responsibilities |
| `integrations.md` | External integrations |
| `known-issues.md` | Open issues and their status |
| `handoff/CURRENT.md` | Latest handoff and next steps |
| `handoff/HISTORY.md` | Completed handoffs |
| `handoff/sessions/` | Individual session records |

Decision records include an ID, date, status, decision and rationale. Changes to approved decisions require renewed user approval.

Handoff records include agent, date, completed work, remaining work and relevant file paths. Preserve prior records when completing a handoff.

The local CLI at scripts/td-memory.mjs implements Project Memory, Memory Management, Agent Handoff and Project Context. The existing MCP Bridge registers these operations through remote-mcp-bridge/memory-tools.mjs. See docs/ai-memory/index.md for usage.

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

## Blood experiment clone

The separate `Tunnel Dashboard (TD) BLOOD` folder is the Blood experiment clone. It is not the source of truth and is excluded from portable and desktop builds (`scripts/Build-Portable.ps1`). Blood native artefacts used by TD live in `experiments/`: `blood-native-capture/live-service/` and `blood-computer-control/`. Update TD first, then copy any needed experiment report or helper into `experiments/` with its path unchanged.

## Data and safety boundaries

Credentials, Tunnel profiles, usage counters, and operational logs stay in the Windows user profile under AppData/LocalAppData. They are not part of the project source. A folder relocation must be treated as a coordinated migration and verified against the Tunnel profile, scheduled tasks, Serena configuration, and all launch scripts.

