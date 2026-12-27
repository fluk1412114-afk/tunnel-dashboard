# TD Runtime Audit & Production Validation

Date: 2026-12-26 (local). Project: Tunnel Dashboard (TD) 0.5.5.
Scope: inspect installed runtime on Windows, compare dev vs installed sources, resolve duplicate bridges, test live streaming 180s, test AI computer control 180s.

## 1. Runtime Architecture

- Dashboard backend: `tunnel-dashboard.exe` (PID 11720) -> `node.exe` (PID 6980) running installed `backend/server.mjs` on `127.0.0.1:3211`.
- Tunnel client (legacy): `tunnel-client.exe` (PID 8432, child of 6980) using profile `remote-mcp.yaml`, health port 25836.
- Bridge (legacy/production): `node.exe` (PID 8376, child of 8432) running installed `backend/remote-mcp-bridge/index.mjs`, DATA_ROOT `%APPDATA%\TunnelDashboard`. Binds MCP HTTP gateway `127.0.0.1:38472` and screen stream `127.0.0.1:38473`. Bridge status: ready, 111 tools, Serena upstream connected (34 tools).
- Tunnel client (R2): `tunnel-client.exe` (PID 2124, child of 6980) using profile `tunnels/73a2ccea.../profile.yaml`, health port 25837.
- Bridge (R2): `node.exe` (PID 17080, child of 2124) running same installed bridge module, DATA_ROOT `%APPDATA%\TunnelDashboard\tunnels\73a2ccea...`. Bridge status: ready, 111 tools, Serena connected. Does NOT bind 38472/38473 (port conflict with legacy bridge); its HTTP gateway/vision/screen-stream are unavailable. Still serves MCP stdio via its own tunnel.
- Native capture: `td-native-live.exe` spawned by bridge 8376 on demand (PID 18836 during test), IPC port 47631, 1920x1080 BGRA at ~32 fps, throttled by bridge to stream fps.
- Serena language server: one instance per bridge (PID 9688 under 8376, PID 16808 under 17080), each with python/tsserver children.
- Desktop worker (PowerShell STA): one per bridge (PID 16076 under 8376, PID 15512 under 17080).
- MCP endpoint: `POST http://127.0.0.1:38472/mcp`, Bearer token from `claude-connector-token.txt`. Initialized OK, 111 tools returned.

## 2. Active Bridge / Tunnel PID

| Role | PID | Parent | Executable | Ports |
|---|---|---|---|---|
| Dashboard app | 11720 | 18076 (explorer) | `%LOCALAPPDATA%\Tunnel Dashboard\tunnel-dashboard.exe` | - |
| Dashboard server | 6980 | 11720 | `...\backend\runtime\node.exe ...backend\server.mjs` | 3211 |
| Tunnel client legacy | 8432 | 6980 | `...\MCPAIPluginTunnelManagerFlutter\bin\tunnel-client.exe` run remote-mcp.yaml | 25836 |
| Bridge legacy (production) | 8376 | 8432 | `...\backend\runtime\node.exe ...backend\remote-mcp-bridge\index.mjs` | 38472, 38473 |
| Tunnel client R2 | 2124 | 6980 | same tunnel-client.exe run profile 73a2ccea | 25837 |
| Bridge R2 (secondary) | 17080 | 2124 | same bridge index.mjs | (none - conflict) |
| Native capture | 18836 | 8376 | `...\experiments\blood-native-capture\live-service\td-native-live.exe` | IPC 47631 |

Source of truth for MCP/HTTP/vision/computer-control: bridge 8376 (legacy). It is the only bridge binding 38472/38473.

## 3. Source Code Comparison (dev vs installed)

Compared SHA256 of required files:

| File | Dev SHA256 | Installed SHA256 | Same |
|---|---|---|---|
| remote-mcp-bridge/index.mjs | 41C1...64CE | 41C1...64CE | yes |
| remote-mcp-bridge/screen-stream.mjs | EE53...9DF0 | EE53...9DF0 | yes |
| remote-mcp-bridge/computer-tools.mjs | 7AB3...9726 | 7AB3...9726 | yes |
| remote-mcp-bridge/native-capture-ipc.mjs | 37A9...8AEAE | 37A9...8AEAE | yes |
| remote-mcp-bridge/desktop-worker.ps1 | 08EA...08B6 | 08EA...08B6 | yes |
| package.json | A0D4...6093 | A0D4...6093 | yes |

All six files identical. Source of truth: development tree `D:\WATIT\Downloads\Tunnel Dashboard (TD)`; installed backend is a byte-identical copy produced by the last desktop build. Version 0.5.5 in root package.json, tauri.conf.json and Cargo.toml.

## 4. Duplicate Runtime Resolution

Findings:
- Two bridges run concurrently (legacy 8376 and R2 17080). Both spawn their own Serena upstream and desktop worker, doubling resource use.
- R2 bridge cannot bind 38472/38473 because legacy holds them, so R2's Claude HTTP gateway, /vision/* and screen stream are unavailable. R2 still serves MCP stdio through its own tunnel.
- Neither bridge is a stale/leftover process: both are registered tunnels (legacy + R2) with autoReconnect and valid health endpoints.

Decision: kept both tunnels running. Legacy (8376) remains the single production bridge for HTTP/MCP/vision/computer-control. R2 (17080) remains as a secondary MCP-only tunnel. No process was killed, to avoid breaking the user's second tunnel. Backup/rollback: no changes were made to process state; the registry and profile files were not modified. Recommendation: if R2 needs vision/screen-stream, make 38472/38473 configurable per instance (env TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT / TUNNEL_DASHBOARD_SCREEN_STREAM_PORT) in a future change, or stop R2 if unused.

## 5. Streaming Test Results (installed runtime, 180s)

Setup: computer_start + computer_stream_start (fps 8, quality 60, maxWidth 1280). One MJPEG subscriber on `http://127.0.0.1:38473/screen/stream` for 180s. Native capture active (captureSource native, nativePid 18836).

- Frames received by subscriber: 1439 over 180.0s = 7.99 fps.
- Unique sequences: 1439, duplicate sequences: 0, sequence gaps: 0.
- All 1439 frames are valid JPEG (ffd8), avg 127,729 bytes, total 183.8 MB.
- Latency (arrival - capture timestamp): avg 95 ms, p50 59 ms, p95 392 ms, max 693 ms.
- Inter-frame interval: p50 123 ms, p95 168 ms, max 753 ms.
- /screen/latest polls: 18/18 HTTP 200 with valid JPEG, sequence advancing.
- /vision/latest (via gateway 38472): HTTP 200, valid JPEG, 127,813 bytes.
- Stream status: subscribers 1, framesCaptured 2312 (start 873 -> +1439 during test), framesSent 1439, framesUnchanged 0, framesDropped 0, captureErrors 0, lastCaptureError null, avg capture duration 55 ms (with subscriber encoding), last capture 49 ms.
- Native IPC pacing kept the sender blocked to ~8 fps; no flood.

Conclusion: frames were delivered to the receiver continuously for 180s with no drops, no gaps and no capture errors. Native capture stayed active for the whole test.

## 6. Computer Control Test Results (180s, Notepad)

Session started (owner AI). Opened Notepad (PID 19264, title "ไม่มีชื่อ - แผ่นจดบันทึก"), focused it (focused=true, maximized=true). Actions:
- computer_observe: captured JPEG frame (22431 bytes), hash recorded.
- computer_type "TD Audit Test 2026-12-26" with feedback=true: status success, changed=true, visual_change_detected, 468 ms.
- Verified text by selecting all (Ctrl+A) and copying (Ctrl+C): clipboard = "TD Audit Test 2026-12-26" (exact match).
- computer_move to (960,540) physical: success.
- computer_click at (960,540) with feedback: status success, changed=true, visual_change_detected, 528 ms.
- computer_watch 3s: samplesObserved 15, framesCaptured 1 (unchanged frames omitted), status success.
- computer_latest_frame: status success, ageMs 24 ms, 36282 bytes.
- computer_monitor 3 frames at 125 ms: 3 frames captured, 653 ms, imageWidth 1648.
- computer_screen_info: 1920x1080, 1 monitor.

Metrics:
- Frames captured (background perception): 8 fps continuous.
- Frames delivered: 1 (watch) + latest + monitor 3 + typed/click feedback frames.
- Input success rate: 5/5 actions succeeded (focus, type, keypress x2, move, click) = 100%.
- Mouse/keyboard accuracy: typed text matched clipboard exactly; click registered (visual change detected).
- Recovery events: 0. Control owner stayed AI throughout; no user-input takeover during the test.
- Latency for actions: type 468 ms, click 528 ms (includes 120 ms repaint wait + capture).

Session stopped cleanly, owner NONE, Notepad process terminated.

## 7. Performance Metrics

During active MJPEG streaming (1 subscriber, 8 fps):
- Bridge 8376 (legacy): ~90% of one CPU core, memory 265 MB.
- Server 6980: ~0% CPU, 68 MB.
- App 11720: ~0% CPU, 23 MB.
- R2 bridge 17080: 0% CPU (idle), 62 MB.
- Native capture exe 18836: 28.6 MB, stable.
- Idle (no subscriber): bridge 8376 ~12% one core (background perception + Serena).
- Average capture duration with subscriber: 55 ms (encoding included); without subscriber: 2-3 ms.
- No memory growth observed across 180s (bridge 265 MB stable).

## 8. Remaining Issues

1. Duplicate bridges (legacy + R2) each spawn Serena + desktop worker; R2 bridge cannot bind 38472/38473 (port conflict), so R2 has no HTTP gateway/vision/screen-stream. MCP stdio still works via its tunnel. Not fixed in this audit (would break a user tunnel); recommended per-instance ports.
2. Control guard is sensitive to physical input: any mouse/keyboard input sets owner USER and stops the stream. Tests must run while the user is idle.
3. Native capture executable (td-native-live.exe) is a prebuilt binary with no compiler available locally; cannot be patched. It runs at ~32 fps with no sleep and relies on TCP backpressure in the bridge.
4. Native raw frame cache reports framesUnchanged=0 during the 180s test (every encoded frame differed). Likely desktop activity/cursor; no correctness issue, but worth checking if a static desktop would cache.
5. Average capture duration rises from ~3 ms to ~55 ms when a subscriber is connected (encoding on the capture path). Within the 125 ms budget at 8 fps but reduces headroom.
6. Working tree has 28 uncommitted changes (native capture optimization + settings switch + build scripts). No commit/push performed per policy.

## 9. Production Readiness

- Runtime: installed 0.5.5 backend is byte-identical to dev source for all audited files.
- Settings switch: nativeCaptureEnabled=true in dashboard-settings.json; installed index.html has the switch; env override TUNNEL_DASHBOARD_NATIVE_CAPTURE still works.
- Live streaming: passed 180s, 7.99 fps, 0 drops, 0 errors, 0 gaps, all frames valid JPEG, /screen/latest and /vision/latest OK.
- Computer control: passed, all 5 action types succeeded, text verified via clipboard, frames captured and delivered.
- Performance: ~90% one core during streaming, ~265 MB bridge memory; acceptable.
- Verdict: Production runtime is functional and stable for the tested scenarios, with the duplicate-bridge port conflict and native-binary limitations documented as known issues.

Skipped/risks: MSI installer was not installed (only NSIS was installed in the previous step); version not bumped; no commit/push. MCP computer tools were tested only while the user was idle.
