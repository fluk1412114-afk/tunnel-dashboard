# Phase 2 — Blood Computer Control Implementation Results

Date: 2026-12-27
Scope: isolated Blood experiment clone only. No installed TD Bridge, installer, live session, or production computer-control route was changed.

## Completed work

1. **Native API inspection:** confirmed the current Blood capture package exposes capture/IPC FFI but no mouse or keyboard injection API. Added a separate `blood-computer-control` experiment rather than coupling input injection into the screen-capture process.
2. **Blood Runtime / Windows FFI:** added `computer_control.c` and a Blood entry point using `extern service`. Native implementation uses Windows `SendInput` for absolute virtual-desktop mouse movement, left/right/middle button down/up, virtual-key down/up, and UTF-8 Unicode text input.
3. **Capture coexistence:** the existing Blood native screen-capture service and its IPC protocol remain unchanged. Control runs as a separate worker so input injection cannot block or destabilize frame capture.
4. **Node.js IPC:** added `remote-mcp-bridge/blood-control-ipc.mjs` and tests. Protocol v1 is a 24-byte little-endian request header and 8-byte response; one request per TCP loopback connection. Listener binds only to `127.0.0.1:47632`; request text is capped at 4096 UTF-8 bytes.
5. **Performance / correctness probe:** started the compiled Blood worker, completed 100 loopback request/response round trips using out-of-bounds coordinates (so Windows rejected the input without moving the cursor), and measured p50 0.215 ms / p95 0.530 ms on this machine. The out-of-bounds guard returned a Windows error as expected. This measures IPC + validation round-trip only, not successful physical input latency or full AI action latency.
6. **Fallback / rollback boundary:** production computer tools remain unchanged and continue using the existing desktop worker. The Blood adapter is not wired into `computer-tools.mjs` and is not enabled by default. Rollback is simply not launching the Blood worker; no production route needs a code rollback.

## Verification

- Blood 0.0.23 `blood check`: PASS.
- Blood tests: 3 passed, 0 failed.
- Blood `lint`: 0 findings.
- Release build: `td-blood-control.exe` succeeded.
- Node syntax checks: PASS.
- Node IPC tests: 3 passed, 0 failed.
- Worker startup + ping handshake: PASS.
- Out-of-bounds mouse request: rejected by Windows; no cursor movement was issued.
- Worker shutdown: process exited; no `td-blood-control` process remained.
- No actual click, key press, or text was injected during automated tests.

## Security / operational limitations

- Loopback TCP is local-only but currently has no per-process authentication. Do not expose or forward port 47632.
- A local process running as the same Windows user may be able to connect to the listener while the worker is active.
- Key input accepts virtual-key codes, not the existing SendKeys string syntax; an explicit, tested mapping layer is required before routing `computer_keypress` through Blood.
- The adapter currently has no automatic reconnect/restart policy. Its owner must stop the worker on session end and fall back to the existing desktop worker on startup or IPC failure.
- Mouse, button, key and Unicode typing still require controlled interactive validation with a visible target window before production integration.

## Next gate before production use

Run an explicitly supervised desktop test for move, each mouse button, key down/up, Unicode typing, user-control takeover, worker crash/restart, and cursor ownership. Then integrate behind `TUNNEL_DASHBOARD_BLOOD_CONTROL=1`, preserving the existing desktop worker as automatic fallback. Do not change the default until those tests pass.
