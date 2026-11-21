# Tunnel Dashboard (TD) — Desktop App architecture plan

## Proposed stack

- Tauri 2 + Rust: Windows desktop shell and native process lifecycle.
- Vite + Vanilla TypeScript: frontend without React or another UI framework.
- Existing Node.js backend: retained as the compatibility layer for Tunnel, Bridge, Serena, usage history, and existing HTTP/SSE APIs.

## Current state

The active product remains the local web Dashboard served by the root `server.mjs` and `index.html`.

A separate `apps/desktop/` implementation is **not present in the current repository tree** and is not an available or supported application yet. This document describes the proposed architecture only; it is not an installation guide and must not be read as evidence that the Desktop App has been implemented.

## Migration rules

1. Keep the existing root `server.mjs` and `remote-mcp-bridge/` in place during any future migration.
2. When implementation begins, isolate the desktop app under `apps/desktop/` so it can be developed independently.
3. Do not restart, stop, or reconfigure the live Dashboard, Tunnel Client, Bridge, or Serena as part of frontend scaffolding.
4. Do not reset Context counters, Session counters, or usage history.
5. Before Rust manages the Node.js child process, implement readiness checks, single-instance protection, graceful shutdown, and orphan-process recovery.
6. Keep credentials and runtime data outside the public repository. Never bundle a user's API key, Tunnel ID, profile, usage ledger, or local logs.
7. The Node.js API must remain loopback-only and preserve existing origin/host protections.

## Suggested implementation order

1. Create and validate the isolated Tauri/Vite shell.
2. Connect the shell to the existing loopback API without changing backend lifecycle.
3. Implement native process supervision only after readiness, shutdown, and single-instance behavior are tested.
4. Verify upgrade, rollback, credential isolation, and recovery paths before treating it as a replacement for the web Dashboard.
