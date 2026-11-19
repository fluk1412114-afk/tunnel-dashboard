# Local Remote Bridge for Claude Desktop

Local stdio MCP server for Windows. Claude Desktop starts the Node process directly; no network listener or public port is opened.

## Current tools

- `system_info`
- `list_directory`, `read_file`, `write_file`, `create_directory`
- `run_powershell` (runs as the signed-in user, not elevated)
- `desktop_screenshot`, `desktop_click`, `desktop_scroll`, `desktop_type_text`, `desktop_keypress`
- `browser_status`, `browser_tabs`, `browser_navigate`, `browser_click`, `browser_fill`, `browser_screenshot`

Filesystem tools are restricted to `C:\Project` and the user's Documents, Desktop, Downloads, and Claude folders. `run_powershell` is intentionally powerful and can access other locations with the current user's permissions. Review commands before execution.

Desktop controls use Windows Forms / user32 through `desktop.ps1`. They operate on the currently visible desktop session. Text entry pastes through the Windows clipboard.

Browser tools reuse the existing Playwright package and CDP helper from `%USERPROFILE%\.agents\skills\meta`. They attach only to the dedicated Meta AI Chrome profile on port 9222. They do not launch Chrome or attach to another Chrome profile. Start that profile separately with the existing `launch-meta-cdp.js` helper when browser access is wanted.

## Test

```powershell
npm test
```

The smoke test checks MCP handshake/tool discovery, system information, file write/read, path guard, PowerShell execution, desktop screenshot, and CDP availability.

## Claude Desktop

Configured as a local stdio MCP server in `%APPDATA%\Claude\claude_desktop_config.json` using the absolute Node executable and `index.mjs` path. Fully quit and reopen Claude Desktop to load configuration. Then open Settings > Developer or the Connectors menu and verify `local-remote-bridge` and its tools.

## Aggregated MCP tools

At startup, the bridge connects to the installed Serena MCP server for the project at `C:\Project` and the locally cached Desktop Commander MCP server (version 0.3.4). Their tools are proxied without copying their implementation:

- `serena__<tool_name>` â€” Serena tools (34 currently exposed with the configured desktop-app context).
- `desktop_commander__<tool_name>` â€” Desktop Commander tools (25 currently exposed).
- `upstream_status` â€” read-only connection and tool-count status.

The original 17 bridge tools remain available. If either upstream is unavailable, the bridge still starts and reports that upstream as disconnected.

The existing Codex MCP registration already starts `index.mjs` directly, so restart the desktop app after updating the bridge to reload its tool list. `Start-Bridge.cmd` is a manual launcher for troubleshooting; do not run it while the desktop app is already running this same MCP server.


