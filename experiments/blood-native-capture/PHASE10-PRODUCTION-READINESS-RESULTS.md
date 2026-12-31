# Phase 10 — Production Readiness Results

Date: 2026-12-26
Scope: Blood clone only. No production Bridge restart, installer, or commit.

## Lifecycle fix found while testing

`screen-stream.mjs` could lose native capture when the stream was stopped and restarted quickly (for example `computer_take_control` then `computer_return_control`): `stop()` closed the IPC server asynchronously, and `start()` saw `nativeStopping = true` and skipped starting a new native worker for that whole session.

Fix: `stopNativeWorker()` now returns a single tracked stop promise. `startNativeWorker()` waits for it before binding the port again, and `disableNative()` / the native child `close` handler reuse the same cleanup path.

## New test: `native-production-readiness-test.mjs`

Uses the real `td-native-live.exe` on the real desktop and a fake legacy `captureJpeg` (2×2 JPEG) so legacy fallback can be detected. Output: `remote-mcp-bridge/phase10-production-readiness-metrics.json`.

| Scenario | Result | Evidence |
|---|---|---|
| Default mode (no env override) | PASS | `source: native`, new native PID, `/screen/latest` HTTP 200, 640×360 JPEG |
| Quick stop → start in same tick | PASS | native PID 18364 → 14704, source `native`, old PID exited |
| Native process killed while streaming | PASS | source `legacy`, `nativePid: null`, frames continue, HTTP 200; stderr: `Native capture failed; using legacy capture: read ECONNRESET` |
| `TUNNEL_DASHBOARD_NATIVE_CAPTURE=0` | PASS | no native PID, legacy capture used, HTTP 200 |
| Default mode, missing executable | PASS | source `legacy`, no native PID, legacy capture used, HTTP 200 |
| 5 default-mode start/stop cycles | PASS | all 5 cycles connected native (PIDs 4812, 13676, 17092, 2252, 14672); every PID exited after shutdown |

## Regression suite (after default change)

All PASS: `screen-stream.test.mjs`, `claude-http.test.mjs`, `vision-phase13.test.mjs`, `computer-return-to-origin.test.mjs`, `feedback.test.mjs`, `native-recovery-test.mjs`, `native-screen-stream.test.mjs`, `native-capture-ipc.test.mjs`.

No `td-native-live` process remained after the suite.

Test fixtures that assert legacy-only behavior (`screen-stream.test.mjs`, `claude-http.test.mjs`, `vision-phase13.test.mjs`) now set `TUNNEL_DASHBOARD_NATIVE_CAPTURE=0` explicitly.

## Known limits

- The native executable always connects to port `47631`. If `TUNNEL_DASHBOARD_NATIVE_CAPTURE_PORT` is set to another value, the receiver binds there and the worker never connects (legacy fallback applies).
- After a native failure the stream stays on legacy until the stream is stopped and started again; there is no timed native retry.
- Tests ran on one machine with an interactive desktop. Locked/remote-desktop sessions, sleep/resume, and many-hour runs are not covered.
