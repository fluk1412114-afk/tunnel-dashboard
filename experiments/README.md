# Experiments and native components

This directory contains engineering experiments and native binaries that the desktop backend uses.

## Layout

- `blood-native-capture/live-service/` — production native screen-capture binary and its Blood/C source inputs (`main.blood`, `package.blood`, `screen_capture.c`). The binary is built with Blood 0.0.23.

## Native capture binary

- Production file: `blood-native-capture/live-service/td-native-live.exe`
- Pinned SHA-256: `4213883F93832FD2D8CFF0F833B8CC4B2D867FB9B8D1288EF721493F0A54288E`
- The installed Tunnel Dashboard 0.5.5 build ships the same binary hash.

`scripts/Build-Portable.ps1` verifies the pinned hash in the staging directory before it creates the ZIP. `scripts/Build-Desktop.ps1` runs the portable build first, then copies the verified executable to `apps/desktop/src-tauri/resources/backend/experiments/blood-native-capture/live-service/`. Tauri bundles `resources/backend` as the installed `backend` directory.

Do not move or replace the executable without updating all of these together:

1. the pinned hash in `scripts/Build-Portable.ps1` and this file;
2. the runtime lookup in `remote-mcp-bridge/screen-stream.mjs`, which resolves `../experiments/blood-native-capture/live-service/td-native-live.exe` from the bridge directory, or the `TUNNEL_DASHBOARD_NATIVE_CAPTURE_EXE` override;
3. the required-file lists in `scripts/Build-Portable.ps1` and `scripts/Build-Desktop.ps1`.

## Runtime switch

Native capture is the default. The Dashboard Setting `nativeCaptureEnabled` (stored in `dashboard-settings.json`) selects it, and `TUNNEL_DASHBOARD_NATIVE_CAPTURE=0` or `=1` overrides the setting. The choice applies when the next screen stream starts. A missing executable, spawn failure, IPC error, or native process exit falls back to legacy capture without a Bridge restart.

## Tests

`remote-mcp-bridge/native-capture-ipc.test.mjs` runs in the Bridge `npm test` and checks the IPC receiver with a synthetic sender. Tests that need the real executable and an interactive desktop (`native-screen-stream.test.mjs`, `native-recovery-test.mjs`, `native-production-readiness-test.mjs`, `native-stability-test.mjs`) are run manually.
