# Tunnel Dashboard (TD)

A local-only Windows control center for OpenAI Tunnel, Remote MCP Bridge, and Serena. The Dashboard and Bridge are maintained as one project: the Bridge source and runtime dependencies live inside this repository.

## Windows Desktop App

The Tauri 2 Desktop app wraps the existing Dashboard UI and starts the bundled Node.js backend when needed. It reuses the existing per-user Tunnel, Bridge, Serena, credential, usage, and log data; it does not create a separate data store.

Build the Windows NSIS/MSI installers from a Windows development machine with Node.js/npm, Rust/Cargo, and the Windows C++ build tools:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\Build-Desktop.ps1
```

The target PC does not need Node.js because the Node.js 22 LTS runtime and Bridge dependencies are bundled. The desktop app uses a single-instance guard and refuses to start a duplicate backend if port 3211 belongs to an unknown or incompatible process. See [Desktop architecture](docs/DESKTOP-ARCHITECTURE.md).

## Guides

- [คู่มือติดตั้งและใช้งานภาษาไทย](docs/MULTI-TUNNEL-USER-GUIDE.md)
- [Multi-Tunnel architecture and delivery plan](docs/MULTI-TUNNEL-ARCHITECTURE.md) — implementation status, isolation rules, and remaining verification.

## AI-assisted development

TD includes the unified Ponytail development skill at `.agents/skills/ponytail/SKILL.md`. AI collaborators should read this file before coding when the host supports project-local skills.

Use `/ponytail` for the default Full workflow. Switch levels with `/ponytail lite`, `/ponytail full`, `/ponytail ultra`, or `/ponytail off`. Read-only actions: `/ponytail review`, `/ponytail audit`, `/ponytail debt`, `/ponytail gain`, and `/ponytail help`. Slash-command support depends on the AI host; the skill file is the source of truth for its behavior.

## First-time setup on another Windows PC

1. Download the latest `TunnelDashboard-Windows-x64-Node22-*.zip` from the GitHub Releases page and extract the entire folder.
2. Double-click `Start-Dashboard.bat`. The release package includes its own portable Node.js runtime and preinstalled Remote MCP Bridge dependencies; no separate Node.js installation is required.
3. Open **Overview + Settings**.
4. Create or copy your Tunnel ID from [OpenAI Tunnel settings](https://platform.openai.com/settings/organization/tunnels), paste it into **Tunnel ID**, and save.
5. Create an API Key at [OpenAI API Keys](https://platform.openai.com/api-keys), paste it into **OpenAI API Key**, and save. Use the API Key assigned for this device.
6. Click **Start Tunnel**.

Keep the extracted application folder in a stable location. Each Windows PC stores its API Key locally using Windows DPAPI and must be configured with its own Tunnel ID and API Key. Do not copy a configured credential file or Tunnel profile from another PC.

For developers running directly from a source checkout, Node.js 22 LTS (or newer supported Node.js 22 release) and npm are still required; `Start-Dashboard.bat` can use the system installation as a fallback.

## Updating an existing installation

- Keep the application folder at the same stable path. Close the Dashboard before replacing application files; if a Tunnel session is active, stop it intentionally from the Dashboard first.
- Extract the new release ZIP to a temporary folder, verify the required runtime, server, launcher, scripts, and Bridge dependency files, then copy the new application files over the existing application folder.
- Do not delete or replace `%APPDATA%\\TunnelDashboard`, `%APPDATA%\\tunnel-client`, or `%LOCALAPPDATA%\\TunnelDashboard`. These folders hold machine-specific credentials, profiles, Multi-Tunnel registry, Serena workspace settings, logs, and usage data.
- `Start-Dashboard.bat` validates the Bridge dependency tree with `npm ls` and runs `npm ci` only when dependencies are incomplete or invalid.
- If the application folder is moved, reinstall the Auto Startup scheduled task so it points to the new path.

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
- `apps/desktop/` is an isolated Tauri/Vite desktop-shell prototype. It is not the active Dashboard frontend or runtime yet.
- Credentials, Tunnel profiles, usage ledgers, and logs remain under the user profile in AppData/LocalAppData, not in the project folder.

Keep the current project path stable while the live Tunnel profile, startup tasks, and Serena configuration refer to it. A future folder relocation should be handled as a coordinated migration, not a simple rename.
## Remote MCP Bridge

The Bridge source, launcher, and dependency lockfile are embedded in `remote-mcp-bridge/`. The portable release ZIP includes the Bridge npm dependencies, so it does not need to install them on first launch. A source checkout without `node_modules` installs the dependencies through `Start-Dashboard.bat`. The Tunnel Client executable is bundled at `remote-mcp-bridge/vendor/tunnel-client/tunnel-client.exe` and is copied to the per-user application folder when **Start Tunnel** is first used.

The embedded Bridge uses the portable Node.js runtime shipped in the `runtime/` folder. The Dashboard passes that runtime executable and `remote-mcp-bridge/index.mjs` to the Tunnel Client as one quoted command string, preserving the MCP stdio streams without a separate launcher executable. The release ZIP includes the Bridge's installed `node_modules`, so first launch does not need npm or a system Node.js installation.

## Notes

- The project is currently packaged for Windows x64.
- The portable release is built for Windows x64 and includes Node.js plus the Bridge dependencies. Internet access is not needed to install those components on the target PC; internet access is still required to connect to OpenAI services and access Platform pages.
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


