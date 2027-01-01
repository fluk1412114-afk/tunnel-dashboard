# Tunnel Dashboard Architecture

Last verified: 2027-01-02. Version: 0.5.9.

## Product boundary

Tunnel Dashboard (TD) is a Windows-focused, local-first application. The repository root is the canonical source tree. The nested `Tunnel Dashboard (TD) BLOOD/` directory is an older experiment/clone, not the source of truth.

## Current runtime

```text
Browser / Tauri WebView
        |
        v
Shared Dashboard UI (root index.html)
        |
        v
Node.js ESM backend (server.mjs, 127.0.0.1:3211)
        |
        +--> Tunnel Client lifecycle and profiles
        |
        +--> Remote MCP Bridge (remote-mcp-bridge/)
        |       +--> MCP tools and upstream integrations
        |       +--> Blood native capture worker
        |       +--> Blood computer-control worker
        |
        +--> user data under Windows AppData

Windows Desktop:
Tauri 2 shell -> bundled backend/runtime -> same shared UI/backend
```

Node.js remains the production Dashboard backend and MCP Bridge. The Blood backend and Blood runtime packages under `experiments/` are parallel development services and are not wired into normal production startup. Do not describe the Node backend as replaced.

## Main components

| Component | Source | Responsibility |
|---|---|---|
| Shared UI | `index.html` | Browser and desktop Dashboard interface |
| Backend | `server.mjs` | Local HTTP API, UI serving and process coordination |
| Multi-Tunnel | `multi-tunnel.mjs` | Tunnel profile and instance lifecycle |
| MCP Bridge | `remote-mcp-bridge/` | MCP server, tool registration and upstream integrations |
| Desktop shell | `apps/desktop/` | Tauri 2 Windows application |
| Windows automation/build | `scripts/` | Startup, watchdog, validation and packaging |
| Blood components | `experiments/` | Native workers and isolated Blood migration pilots |
| Central agent memory | `docs/ai-memory/` | Shared progressive context and handoff records |

## Blood status

Production Blood-native components already include the native capture worker and computer-control worker. The separate `experiments/blood-runtime/` (Phase 1) and `experiments/blood-backend/` (Phase 2) packages are not production-wired. See [Blood Core Architecture](docs/BLOOD-CORE-ARCHITECTURE.md), [Phase 1](docs/BLOOD-MIGRATION-PHASE1.md), [Phase 2](docs/BLOOD-MIGRATION-PHASE2.md), and [Roadmap](ROADMAP.md).

## Data and security boundaries

- The Dashboard backend binds to loopback `127.0.0.1:3211`.
- User settings, Tunnel profiles, credentials, usage and operational logs belong in Windows user-data locations, not source control.
- Never copy secrets or populated user profiles into docs, tests, commits or releases.
- The Tunnel Client owns its Bridge child-process lifecycle; do not start a duplicate Bridge manually.
- Preserve the shared UI: do not create a second desktop-only UI implementation.
- Treat privileged execution, approval, and tool authorization as trust-boundary code. Verify current implementation and tests before claiming a control is active.

## Authority and conflict resolution

1. Runtime source and tests determine implemented behavior.
2. Current phase reports determine migration progress only where supported by their recorded evidence.
3. Specifications define intended contracts, not proof of implementation.
4. This document is a map, not a substitute for inspecting task-relevant source.

When architecture changes, update this file and the relevant detailed specification in the same change.
