# TD Tech Stack

- Root package: private Node.js ES modules (`"type":"module"`), Node.js 22 LTS or newer supported Node 22 release, npm.
- Backend and shared UI: Node.js `server.mjs`; root UI is `index.html` (not a conventional frontend src tree).
- MCP Bridge: separate Node ESM package at `remote-mcp-bridge/`; dependencies include MCP SDK client/server, `playwright-core`, and `zod`. Bridge starts via `node index.mjs`.
- Desktop shell: Tauri 2, Rust/Cargo, Vite, TypeScript under `apps/desktop/`; wraps the existing Dashboard UI/backend.
- Windows automation: PowerShell 5.1 scripts and persistent STA worker; preserve STA for desktop/COM/UI operations.
- Root package scripts: `npm start`, `npm test`. Bridge scripts: `npm start`, `npm test`.
- Desktop build requires Node/npm, Rust toolchain and Windows C++ build tools. See `docs/DESKTOP-ARCHITECTURE.md` and `scripts/Build-Desktop.ps1`.
- Do not add dependencies for small utilities; reuse existing packages and platform APIs.
