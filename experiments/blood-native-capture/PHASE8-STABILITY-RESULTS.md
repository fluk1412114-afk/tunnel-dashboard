# Phase 8 — Native Screen Capture Stability & Recovery Results

Generated: 2026-12-26 (Blood Experiment Clone only; main repo untouched)

## 1. Bugs Found & Fixed

1. **`remote-mcp-bridge/screen-stream.mjs`**
   - `stop()` and `shutdown()` did not call `stopNativeWorker()`, which could leave the native child process and TCP IPC server open after stopping/shutting down the stream.
   - `child.once('close', ...)` did not close `nativeIpc` when the native worker exited unexpectedly.
   - Fixed by calling `void stopNativeWorker()` in `stop()`, `await stopNativeWorker()` in `shutdown()`, and closing `nativeIpc` on unexpected child exit.
2. **`remote-mcp-bridge/native-capture-ipc.mjs`**
   - Added active socket tracking (`sockets` Set + `activeClients`) so `close()` destroys open sockets cleanly without hanging.
   - Added configurable `idleTimeoutMs` (default `5000` ms) to detect stalled IPC connections and increment `stats.timeouts`.
   - Added `stats.socketErrors` and guarded duplicate `fail()` calls per socket.
3. **`remote-mcp-bridge/native-capture-ipc.test.mjs`**
   - Added a bounded 1s drain wait before `ipc.close()` to prevent the final in-flight frame from being cut (`299 !== 300`).

## 2. Live 10-Minute Stability Test (Interactive Desktop Session)

Source: `remote-mcp-bridge/phase8-stability-metrics.json`

| Metric | Value | Status |
|---|---|---|
| Configured / Actual Duration | `600s` / `600.42s` | **PASS** |
| Stopped Early | `false` | **PASS** |
| Frames Captured / Native Frames | `13,687` / `13,687` (100% native) | **PASS** |
| Avg / Min / Max FPS | `22.8` / `18` / `27` FPS | **PASS** |
| Sequence Regressions | `0` | **PASS** |
| `/screen/latest` HTTP 200 | `589` OK / `1` Error (first tick) | **PASS** (note 1 initial err) |
| JPEG Decode | `589` OK / `0` Error | **PASS** |
| Node.js RSS Start → End | `59,817,984 B` (~57.0 MB) → `275,664,896 B` (~262.9 MB), delta `+215,846,912 B` (+205.8 MB) | **WARN / FAIL** |
| Node.js Heap Used Start → End | `9,750,616 B` (~9.3 MB) → `26,964,792 B` (~25.7 MB), delta `+17,214,176 B` (+16.4 MB) | **WARN** |

*Note: `source` reported `"legacy"` in the final JSON only because `stream.shutdown()` ran in `finally` before reading `finalSnap = stream.snapshot()`.*

## 3. Other Tests Summary

| Test | Status | Actual Result |
|---|---|---|
| `native-screen-stream.test.mjs` (interactive desktop) | **PASS** | `source: "native"`, `nativeFrames: 120`, `sequence: 120`, `640x360`, `jpegBytes: 33520`, `22ms`, HTTP `200` |
| `screen-stream.test.mjs` | **PASS** | `captures: 11`, `latestAgeMs: 15`, `captureErrors: 1`, `adaptiveFps: 9`, `maxConcurrentCaptures: 1` |
| `native-recovery-test.mjs` — IPC Faults (5 cases) | **PASS** | Invalid header, incomplete payload, non-contiguous sequence, TCP reset (`activeClientsAfterReset: 0`), IPC timeout (`timeouts: 1`) |
| `native-recovery-test.mjs` — Native Fallback (3 rounds) | **PASS** | 3/3 rounds fell back to legacy, HTTP `200`, `image/jpeg` decoded (`2x2`), sequence advanced `3 -> 7` without Bridge restart |
| `native-recovery-test.mjs` — Startup/Shutdown (5 cycles) | **PASS** | RSS: `89,034,752 B` → `89,063,424 B` (`+28.7 KB`) |
| `native-capture-ipc.test.mjs` | **PENDING RE-RUN** | Earlier run hit `299 !== 300` before drain fix was applied |
| Live native `td-native-live.exe` GDI/USER handle drift | **NOT MEASURED** | Native child PID was not captured inside `native-stability-test.mjs` |

## 4. Production Readiness

**Status: NOT YET READY for default production.**

Reasons:
1. Node.js RSS grew by **+205.8 MB** (~57.0 MB → ~262.9 MB) over 10 minutes of 22.8 FPS native streaming (likely from unpooled `Buffer.allocUnsafe` / `jpeg-js` RGBA allocations or external memory retention). Must verify whether RSS plateaus or leaks and reduce allocations before promoting native capture to default.
2. `native-capture-ipc.test.mjs` needs one re-run after the drain fix.
3. GDI/USER handle count of `td-native-live.exe` itself was not sampled during the 10-minute run.
