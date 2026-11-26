# Hybrid Local-First Dependency Map

Updated: 2026-11-20
Project: `D:\WATIT\Downloads\tunnel-dashboard-main`

## Architecture decision

Keep the Bridge as the local core. Keep Windows/filesystem/PowerShell/desktop/browser operations local. Keep Serena as a local child-process MCP dependency over stdio. Do not call Serena a cloud/Internet upstream: the Bridge starts `C:\Users\Watit\.local\bin\serena.exe` on the same Windows machine and proxies its MCP tools.

The Tunnel Client is a separate connectivity layer. It is not required for the Bridge-to-Serena stdio hop itself, but it is required for the configured remote tunnel access path. Do not stop, restart, or reconfigure it as part of this change.

## Browser path update (2026-11-26)

The browser tools no longer use Playwright-over-CDP on port 9222. `remote-mcp-bridge/edge-browser.mjs` launches an isolated headless Edge persistent context ("Ghost Browser") that never attaches to the user's normal Edge session. The CDP measurement sections below are kept as historical records of the retired design; they are not the current execution path and must not be used to judge Ghost Browser latency.

## Per-tool dependency classification

| Tool(s) | Current execution path | Dependency | Recommendation |
|---|---|---|---|
| `system_info` | Node.js process in Bridge | Windows OS APIs | Keep Local |
| `list_directory`, `read_file` | Node.js filesystem APIs | Local disk and path guard | Keep Local |
| `write_file`, `create_directory` | Node.js filesystem APIs | Local disk and path guard | Keep Local; preserve overwrite safeguards |
| `run_powershell` | Bridge spawns `powershell.exe` | Local PowerShell runtime | Keep Local; retain timeout and user-level permissions |
| `desktop_screenshot`, `desktop_click`, `desktop_scroll`, `desktop_type_text`, `desktop_keypress` | Bridge -> local PowerShell script / Windows desktop | Local interactive session | Keep Local; inherently tied to the active desktop session |
| `browser_*` (`browser_pairing_info`, `browser_status`, `browser_list_tabs`, `browser_get_page`, `browser_get_elements`, `browser_navigate`, `browser_click`, `browser_type`, `browser_screenshot`; aliases `browser_tabs`, `browser_fill`) | Bridge -> Playwright Core -> isolated headless Edge ("Ghost Browser") | Local persistent profile at `%APPDATA%\TunnelDashboard\ghost-browser-profile`; no CDP endpoint, extension, or user-profile attachment | Keep Local; never attach to the user's normal Edge profile |
| `serena__*` (34 tools in inspected runtime) | Bridge -> Serena executable -> MCP stdio -> proxied tool | Local Serena executable, project context and Serena runtime | Keep as Local child-process dependency; proxy boundary adds a small local hop |
| `upstream_status` | Bridge reads in-memory connection status | Local Bridge state | Keep Local |
| Tunnel Client | Dashboard launches/monitors tunnel client | External tunnel service/network | Keep only for remote access; don't put local filesystem/desktop calls through it |

## Measured Bridge-boundary latency

Source: existing `%APPDATA%\TunnelDashboard\usage.jsonl`, filtered to the last 60 minutes at 2026-11-20 around 23:00 Thailand time. Values are observed tool-call durations at the Bridge wrapper, not isolated CPU time or network RTT. The sample includes project-inspection activity, so treat it as an initial baseline, not a controlled benchmark.

### By route

| Route | Calls | Average | P95 | Logged errors |
|---|---:|---:|---:|---:|
| Local filesystem / OS | 46 | 4.3 ms | 9 ms | 28 |
| Local Serena stdio proxy | 195 | 92.2 ms | 144 ms | 9 |
| Local desktop PowerShell | 15 | 281.1 ms | 523 ms | 9 |
| Local browser CDP (historical, retired path) | 23 | 274.3 ms | 1,043 ms | 2 |
| Local PowerShell command | 211 | 2,018.6 ms | 6,963 ms | 16 |

The logged error count is the Bridge wrapper's `outcome=error`; it may include expected failures or diagnostics. It is not proof of a connectivity fault. Investigate before changing retry or routing behavior.

### Selected per-tool observations

| Tool | Calls | Average | P95 | Logged errors |
|---|---:|---:|---:|---:|
| `system_info` | 13 | 6.7 ms | 10 ms | 0 |
| `list_directory` | 1 | 3 ms | 3 ms | 0 |
| `read_file` | 22 | 3.1 ms | 5 ms | 19 |
| `run_powershell` | 210 | 2,026.4 ms | 6,963 ms | 16 |
| `browser_status` | 13 | 77.5 ms | 261 ms | 0 |
| `browser_tabs` | 4 | 307.5 ms | 455 ms | 2 |
| `browser_navigate` | 2 | 1,296 ms | 1,549 ms | 0 |
| `desktop_screenshot` | 15 | 281.1 ms | 523 ms | 9 |
| `upstream_status` | 9 | 3 ms | 7 ms | 0 |

## Measurement changes made

The Dashboard `GET /api/latency` response now adds:

- `byRoute`: call count, average, P50, P95, and logged errors per execution route.
- `byTool`: the same metrics grouped by exact MCP tool name.
- `window: last_60_minutes`.

The grouping is derived from existing Bridge usage records. No new network probes are introduced. Serena timings include the local MCP proxy boundary and Serena's own processing; they are not Internet latency. Tunnel histograms remain aggregate process metrics and are not correlated one-to-one with individual tool calls, so the dashboard must not present their difference as exact per-tool tunnel overhead.

## Change boundaries and safety

- No tool routing was moved from Local to remote.
- No packages were installed.
- No Tunnel Client, Bridge, Serena process, Edge profile, CTX counter, session counter, or enforcement state was reset.
- Existing `session-usage.json` values are not touched.
- The current running Dashboard process has not been restarted; the new `/api/latency` fields become active only after a safe Dashboard reload. Do not restart the Dashboard while it is the parent of the active Tunnel Client unless a coordinated restart is explicitly planned.


## Performance improvements and activation (2026-11-20)

### PowerShell

- Kept `powershell.exe` (Windows PowerShell 5.1) with `-NoProfile -NonInteractive -STA`. A five-run local process-start benchmark measured median 90.9 ms for `powershell.exe` versus 177.5 ms for `pwsh.exe`; switching to PowerShell 7 would be slower on this machine in this test, so the engine was not changed.
- `run_powershell_batch` already exists (up to 20 related commands in one process). Prefer it when several commands can safely share one working directory and process; this amortizes process startup. Keep standalone `run_powershell` for isolated or unrelated commands.
- Do not remove `-STA`: desktop automation and COM/UI operations may depend on it. The observed ~2.0 s average / 6.96 s P95 for historical `run_powershell` calls includes command workload and is not evidence that process startup alone is the bottleneck.

### Browser CDP

- Retained the shared Playwright CDP connection and concurrent-connect coalescing already present in the Bridge.
- Added an endpoint cache alongside the live connection. `browser_status` now reuses the cached endpoint while the connection is healthy instead of rediscovering it on each status check; the cache is invalidated when CDP disconnects.
- Changed `browser_tabs` to collect page titles concurrently while preserving context and tab indices. This removes serial title round-trips when multiple tabs are open.
- Live CDP timing could not be measured in this pass because the dedicated Meta AI Edge CDP profile was not running on port 9222. The normal Edge profile was not attached to and no browser was launched automatically.

### Activation and safety

- `remote-mcp-bridge/index.mjs` passed `node --check` after the edits.
- At that verification point, Bridge was PID 12564 under BridgeLauncher PID 18940. Tunnel Client was PID 18740 and Dashboard PID 15480; neither was restarted during that pass. Later runtime PIDs are recorded in the latest cache-verification section.
- PowerShell smoke test returned Windows PowerShell 5.1.19041.6456 successfully.
- A Bridge-only restart/replacement is reflected by the new Bridge PID; no Dashboard or Tunnel Client restart was issued as part of this change.
- Backup: `_maintenance/backup-perf-20261120/index.mjs`.
- No packages installed; no Edge profile launched; no CTX/Session counters, usage files, enforcement state, Tunnel configuration, or normal Edge profile modified.

### Historical: Live CDP verification (2026-11-20) — retired design

- Started the dedicated Microsoft Edge profile using `%USERPROFILE%\\.agents\\skills\\meta\\scripts\\launch-meta-cdp.js`; verified `Edg/157.0.4341.60` on `127.0.0.1:9222` and the `MetaAI-CDP-Profile` command line. The everyday Edge profile was left untouched.
- `browser_tabs`, latest 10 Bridge usage samples after connection warm-up: average 6.8 ms, median 6 ms, P95 12 ms, range 4–12 ms, 0 errors. It returned two tabs. This is the Bridge-side execution duration, not full ChatGPT/tunnel round-trip.
- `browser_status`, latest 10 Bridge usage samples: average 234.8 ms, median 235 ms, P95 241 ms, range 229–241 ms, 0 errors. It still performs endpoint/process verification and has not shown the same cache benefit as `browser_tabs`.
- Tool-call wall time observed from the remote caller was approximately 0.7–1.6 seconds; that includes tunnel/client transport and must not be compared directly with Bridge-side usage durations.
- The first Edge launcher invocation exceeded the command wrapper timeout, but follow-up checks confirmed the dedicated Edge process and CDP endpoint were successfully started and healthy. No second browser instance was launched.

### Historical: Persistent browser_status cache verification (2026-11-20 23:38 Thailand) — retired design

- Root cause confirmed: the earlier handler checked `cdpBrowser` but never initialized it, so each status call fell through to `findCdpEndpoint()` and took 229–238 ms.
- Changed `browser_status` to call `getCdpBrowser()`. The first call establishes the persistent CDP connection; subsequent calls reuse it. The `disconnected` event continues to clear both `cdpBrowser` and `cdpEndpoint`, so the next call must rediscover the endpoint and reconnect. A failed connect returns `connected: false` and clears the cache.
- Activated in the Bridge runtime. First call reported `reusedConnection: false`; the following nine calls reported `true`.
- Latest 10 Bridge-side samples: `browser_status` = 515, 2, 5, 2, 3, 3, 4, 1, 2, 2 ms. Cold+warm average 53.9 ms, P95 515 ms; warm-only (9 calls) average 2.7 ms, median 2 ms, P95 5 ms, max 5 ms, 0 errors.
- `browser_tabs` latest 10 samples: average 6.3 ms, median 6 ms, P95 10 ms, range 4–10 ms, 0 errors. Warm `browser_status` is now in the same low-millisecond range.
- These are Bridge-side durations, not full remote/tunnel round-trip. The first-call cost is the initial CDP connection setup and is intentionally paid once per Bridge process/session.
- Disconnect recovery was reviewed in code (`browser.on('disconnected')` clears the cache; next `getCdpBrowser()` rediscovers and reconnects) but was not force-tested because that would interrupt the user's active Edge session.
- Backup: `_maintenance/backup-browser-status-cache-20261120-233657/index.mjs`.

## Next optimization candidates

1. Reduce PowerShell process-launch overhead for repeated lightweight local queries, only after identifying safe commands to batch or replace with Node APIs.
2. Superseded: the CDP path and its `browser_status` cache were replaced by the isolated Ghost Browser. Current browser hardening work belongs in `remote-mcp-bridge/edge-browser.mjs`.
3. Investigate logged error outcomes separately before changing any retry behavior.
4. Add controlled repeated samples for representative read-only tools and report median/P95; avoid using one-off calls as performance claims.
5. Keep Serena local stdio. Only split or lazy-load Serena if startup profiling proves it materially delays Bridge readiness; do not replace it with a remote endpoint by default.

