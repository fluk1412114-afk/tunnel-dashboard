# Tunnel Dashboard (TD)

A local-only Windows control center for OpenAI Tunnel, Remote MCP Bridge, and Serena. The Dashboard and Bridge are maintained as one project: the Bridge source and runtime dependencies live inside this repository.

## Guides

- **[คู่มือติดตั้งและใช้งานภาษาไทย](docs/INSTALL-AND-USER-GUIDE-TH.md)** — คู่มือหลัก เรียงตั้งแต่ดาวน์โหลด Source ZIP, ติดตั้ง Node.js, เริ่ม Dashboard, ตั้งค่า Tunnel/API Key, เตรียม Serena และตรวจสอบการเชื่อมต่อ
- [คู่มือการใช้งานและสถานะ Multi-Tunnel](docs/MULTI-TUNNEL-USER-GUIDE.md)
- [Multi-Tunnel architecture and delivery plan](docs/MULTI-TUNNEL-ARCHITECTURE.md) — design document; Multi-Tunnel is not implemented yet.

## First-time setup

**Important:** There is currently no published GitHub Release/Portable ZIP. For a first installation, use the private repository's [Source ZIP](https://github.com/fluk1412114-afk/tunnel-dashboard/archive/refs/heads/main.zip), install Node.js 22 LTS (includes npm), then run `Start-Dashboard.bat`. The launcher installs Bridge dependencies with `npm ci` when they are missing and opens the local Dashboard.

After the Dashboard opens, save your Tunnel ID and device-specific OpenAI API Key in **Overview + Settings**. Serena setup can be started with **ติดตั้ง / อัปเดต Serena** (this also installs uv if needed), or it will be prepared automatically when Start Tunnel is requested. The Tunnel Client is copied into the per-user application folder on first start.

See the [full Thai installation and user guide](docs/INSTALL-AND-USER-GUIDE-TH.md) for the exact order, developer setup, optional auto-start, verification, and troubleshooting.

Keep the extracted application folder in a stable location. Each Windows PC stores its API Key locally using Windows DPAPI and must be configured with its own Tunnel ID and API Key. Do not copy a configured credential file or Tunnel profile from another PC.

## Security and local storage

- The web server listens only on `127.0.0.1:3211`; it is not exposed to the LAN.
- The API Key is encrypted with Windows DPAPI (`LocalMachine`) and stored under `%LOCALAPPDATA%\\TunnelDashboard\\api-key.dpapi`. This keeps each Windows installationโ€s credential local to that device instead of roaming with `%APPDATA%`.
- New credential files use the `TDAPI2:` Base64 envelope around machine-bound DPAPI-protected bytes. The LocalAppData folder inherits the current Windows userโ€s local profile permissions; do not copy credential files to another PC.
- Existing `%APPDATA%\\TunnelDashboard\\api-key.dpapi` credentials using the older `TDAPI1:` (`CurrentUser`) or `ConvertFrom-SecureString` format are migrated to the new machine-local store when they can be decrypted on the original device. If the old file came from another PC and cannot be decrypted, enter and save that deviceโ€s own API Key in Dashboard Settings.
- The API Key is never returned in full to the browser or written to Dashboard activity logs. The Settings field shows a masked preview such as `sk-...JREA`; focusing the field clears the preview so a replacement key can be entered.
- Tunnel ID and the local Bridge command are stored in `%APPDATA%\\tunnel-client\\remote-mcp.yaml`. Existing profiles are backed up before the Dashboard updates their Tunnel ID or MCP command.
- Usage and activity data are stored locally under `%APPDATA%\\TunnelDashboard`.
- Use a separate API Key for each person/device. Do not share API_KEY.txt, `.env` files, DPAPI credential files, or a populated Tunnel profile.

## Start and address

Double-click `Start-Dashboard.bat`. The Dashboard opens at `http://127.0.0.1:3211/ui`.

You can also run `node server.mjs` from this folder after installing the Bridge dependencies.

## Integrated project architecture

- **Tunnel Dashboard (TD)** is the single project and application root. Start it with `Start-Dashboard.bat`.
- `server.mjs` serves the local web UI/API and coordinates Tunnel Client, Bridge, Serena, usage, logs, and reconnect policy.
- `remote-mcp-bridge/` is an internal module of TD. It is a separate stdio MCP process because the Tunnel Client launches MCP providers as child processes; it is not a second dashboard or a Serena plugin.
- Runtime chain: Dashboard -> the current Tunnel Client executable supplied by `MCPAIPluginTunnelManagerFlutter` -> Node.js (remote-mcp-bridge/index.mjs) -> Remote MCP Bridge -> Serena upstream.
- `MCPAIPluginTunnelManagerFlutter` is the Tunnel Client implementation/package location used by the original OpenAI connection workflow. The original/first Tunnel configuration was removed; the active TD profile now contains the current second Tunnel ID only. The folder/process name identifies the client software, not a second active Tunnel connection. TD continues to manage the current Tunnel Client process and profile.
- The active Tunnel Client profile launches the Bridge directly with the current Node.js executable and `remote-mcp-bridge/index.mjs` as its argument. This exact executable-plus-arguments form has passed the live MCP handshake and 34-tool discovery check. The Bridge remains a separate stdio MCP process; the Tunnel Client owns its lifecycle.
- The current UI is `index.html`, served by `server.mjs`. A separate desktop application is not included in this repository snapshot and is not part of the active runtime.
- Credentials, Tunnel profiles, usage ledgers, and logs remain under the user profile in AppData/LocalAppData, not in the project folder.

Keep the current project path stable while the live Tunnel profile, startup tasks, and Serena configuration refer to it. A future folder relocation should be handled as a coordinated migration, not a simple rename.
## Remote MCP Bridge

The Bridge source, launcher, and dependency lockfile are embedded in `remote-mcp-bridge/`. A Portable ZIP generated by `scripts/Build-Portable.ps1` includes the Bridge npm dependencies, so it does not need to install them on first launch. A Source ZIP without `node_modules` installs the dependencies through `Start-Dashboard.bat`. The Tunnel Client executable is bundled at `remote-mcp-bridge/vendor/tunnel-client/tunnel-client.exe` and is copied to the per-user application folder when **Start Tunnel** is first used.

In a generated Portable package, the embedded Bridge uses the portable Node.js runtime shipped in the `runtime/` folder. The Dashboard passes that runtime executable and `remote-mcp-bridge/index.mjs` to the Tunnel Client as one quoted command string, preserving the MCP stdio streams without a separate launcher executable. The generated ZIP includes the Bridge's installed `node_modules`, so first launch does not need npm or a system Node.js installation.

## Notes

- The project is currently packaged for Windows x64.
- The Portable package build targets Windows x64 and includes Node.js plus the Bridge dependencies. This repository currently has no published GitHub Release; the build script only creates a local ZIP until someone publishes it. Internet access is still required during the build and to connect to OpenAI services.
- Developers can generate a fresh portable ZIP with `powershell -ExecutionPolicy Bypass -File scripts\\Build-Portable.ps1`. The build downloads the latest Node.js 22 LTS Windows x64 ZIP, installs Bridge dependencies, assembles the release folder, and writes a SHA-256 checksum next to the ZIP.
- The OpenAI API Key must have the permissions required by the selected Tunnel and API usage.
- The Dashboard does not upload or share the local API Key with this repository.

## Automatic startup after Windows sign-in

To start the Dashboard and start the configured Tunnel automatically after signing in to Windows, run `scripts\\Install-AutoStartup.ps1` in PowerShell. The installer prefers the bundled `runtime\\node.exe` and falls back to system Node.js only for source checkouts. The task runs hidden, reuses a responding Dashboard instance, refuses to spawn a duplicate when port 3211 is occupied by an unknown process, waits up to 120 seconds for the local API, and sends at most one Tunnel start request. Subsequent reconnect attempts are owned by the Dashboard's Auto Reconnect logic, not by repeated Task Scheduler requests. It does not reset Context or open a browser window. AutoStart diagnostics are written to `%LOCALAPPDATA%\\TunnelDashboard\\autostart.log`.

To disable automatic startup, run `scripts\\Uninstall-AutoStartup.ps1`. The normal `Start-Dashboard.bat` launcher remains available for manual startup.

## Reconnect and Watchdog safety

- The Live Log Context Budget is shown as a full-width meter directly below the Live Log description. The old boxed CTX column has been removed; the Reset chat action remains separate from the meter.
- Clear Log, category, and status controls share consistent pill-shaped sizing, borders, focus states, and theme-aware hover/disabled states in both Light and Dark modes.

- Auto Reconnect checks the Tunnel listener with a 5-second health timeout and requires **three consecutive failed checks** before scheduling a recovery attempt. A single slow `/readyz` response does not restart anything.
- If the Tunnel listener is still up but Bridge/Serena is not ready, TD leaves that Tunnel session running and reports a degraded state. It does not stop a live Tunnel just because the Bridge status file is late or temporarily unavailable. Use **Restart Tunnel** only when intentionally replacing that session.
- Auto Reconnect only starts a new Tunnel process after the local Tunnel listener is confirmed unavailable. It never clears Context/CTX.
- `scripts/Watch-Dashboard.ps1` checks both the Dashboard API and UI with 8-second timeouts and repeats a failed health check after 3 seconds before recovery. It only stops a process when port 3211 is owned by the exact Node.js process running this project's `server.mjs`; unrelated listeners are never terminated.
- Watchdog recovery restarts **Dashboard only**. It does not restart Tunnel Client, Bridge, Serena, clear Context, or open extra browser tabs. Logs are written to `%LOCALAPPDATA%\\TunnelDashboard\\dashboard-watchdog.log`.
- The `Tunnel Dashboard Watchdog` scheduled task is enabled and runs the watchdog loop every 20 seconds after sign-in. It has passed both a controlled recovery test on an isolated test port and a live healthy no-op check; it does not restart the live Tunnel or Bridge during a healthy check.
## AI Activity and Live Log

- AI Activity / MCP Tools records observed tool calls, timestamps, duration, status, and selected redacted operation metadata. It is an audit trail, not hidden model reasoning.
- Hidden chain-of-thought is not exposed. Reasoning Summary can only display concise plans or explanations explicitly emitted through a supported application/API channel; TD must not infer or fabricate private reasoning.
- Tool results and file contents are not persisted by default. Secret redaction remains in effect.


