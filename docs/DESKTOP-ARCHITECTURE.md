# Tunnel Dashboard (TD) ? desktop architecture

## Selected stack

- Tauri 2 + Rust: Windows desktop shell and native process lifecycle.
- Vite + Vanilla TypeScript: frontend without React or another UI framework.
- Existing Node.js backend: retained as the compatibility layer for Tunnel, Bridge, Serena, usage history, and existing HTTP/SSE APIs.

## Migration rules

1. Keep the existing root `server.mjs` and `remote-mcp-bridge/` in place during the migration.
2. Build the desktop app under `apps/desktop/` so it can be developed independently.
3. Do not restart, stop, or reconfigure the live Dashboard, Tunnel Client, Bridge, or Serena as part of frontend scaffolding.
4. Do not reset Context counters, Session counters, or usage history.
5. Before Rust manages the Node.js child process, implement readiness checks, single-instance protection, graceful shutdown, and orphan-process recovery.
6. Keep credentials and runtime data outside the public repository. Never bundle a user's API key, Tunnel ID, profile, usage ledger, or local logs.
7. The Node.js API must remain loopback-only and preserve existing origin/host protections.

## Current state

The initial Tauri/Vite/Vanilla TypeScript scaffold is isolated under `apps/desktop/`. It is a UI shell only; it does not yet launch Node.js or connect to the existing backend.
