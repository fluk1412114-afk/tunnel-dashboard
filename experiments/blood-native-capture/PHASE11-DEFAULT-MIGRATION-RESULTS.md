# Phase 11 — Default Migration Results

Date: 2026-12-26
Scope: Blood clone only. No production Bridge restart, installer, commit, or change to the main TD working copy.

## Change

- `remote-mcp-bridge/screen-stream.mjs`: Native Capture is now the default when the screen stream starts. The check changed from `TUNNEL_DASHBOARD_NATIVE_CAPTURE === '1'` to `TUNNEL_DASHBOARD_NATIVE_CAPTURE !== '0'`.
- Switch back to Legacy immediately: set `TUNNEL_DASHBOARD_NATIVE_CAPTURE=0` before the Bridge starts (or before `computer_stream_start`). With `=0`, the native process is never spawned and all frames come from legacy capture.
- Automatic fallback stays active: a missing executable, spawn failure, IPC error, or native process exit switches the active stream to legacy capture without a Bridge restart.
- `NATIVE-CAPTURE-IPC-PROTOCOL.md`: added the runtime switch section.
- Legacy-only test fixtures (`screen-stream.test.mjs`, `claude-http.test.mjs`, `vision-phase13.test.mjs`) now set `TUNNEL_DASHBOARD_NATIVE_CAPTURE=0`.

## Verification

- `native-production-readiness-test.mjs`: PASS. Default mode uses native; `=0` uses legacy only; fallback and lifecycle pass (details in `PHASE10-PRODUCTION-READINESS-RESULTS.md`).
- Regression suite listed in Phase 10: all PASS. No leftover native process after tests.
- No soak test was repeated for Phase 11; the hot path did not change from Phase 9, and the Phase 9 3-minute soak numbers remain the latest memory evidence.

## Rollback

Set `TUNNEL_DASHBOARD_NATIVE_CAPTURE=0` and restart the Bridge (or restart the screen stream). No code change or file removal is needed. If the native executable is missing, the Bridge falls back to legacy by itself.

## Status update (2026-12-27)

This report describes the 0.5.5 snapshot in this clone. The main TD tree (0.5.6) already contains `native-capture-ipc.mjs`, the native capture tests, and `experiments/blood-native-capture/live-service/td-native-live.exe`, and the installed 0.5.5 build ships the same executable hash.

Main TD differs in two ways:

1. The default is now the Dashboard Setting `nativeCaptureEnabled`, with `TUNNEL_DASHBOARD_NATIVE_CAPTURE=0/1` as the override, instead of only the environment check described above.
2. The IPC receiver paces reads to the stream FPS with TCP backpressure, and native BGRA frames are cached raw and encoded on demand.

See `experiments/README.md` in the main TD tree for the current packaging and test contract.
