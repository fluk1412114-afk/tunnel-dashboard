# Remote MCP Bridge - TD internal component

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

At startup, the Bridge starts Serena as a local child-process MCP server over stdio and exposes Serena tools with the `serena__` prefix. The Bridge also registers 17 native local tools for Windows, filesystem, PowerShell, desktop automation, and the dedicated Meta AI CDP browser profile. In the inspected runtime, Serena contributed 34 tools. The Bridge therefore acts as the MCP host and tool aggregator; Serena is one provider, not the host for the Windows tools. If Serena is unavailable, native Bridge tools can still be registered and the upstream is reported as disconnected.

The existing Codex MCP registration already starts `index.mjs` directly, so restart the desktop app after updating the bridge to reload its tool list. `Start-Bridge.cmd` is a manual launcher for troubleshooting; do not run it while the desktop app is already running this same MCP server.




## Performance notes

- Use 
un_powershell_batch for up to 20 related commands so one isolated PowerShell process handles the batch. The existing 
un_powershell tool remains available for a single command.
- Browser CDP tools share one Playwright connection to the dedicated Meta AI Edge profile for the lifetime of the Bridge process. The cache is cleared automatically when the CDP connection disconnects.
- The Bridge does not attach to the normal Microsoft Edge profile and does not launch the dedicated profile automatically.
- When a newer Bridge starts, it first establishes its own dedicated CDP connection, then asks the previous Bridge instance to drain active tool calls, disconnect CDP, close Serena, and exit over a per-user Windows named pipe. If the MCP stdio input closes, the Bridge also disconnects CDP and shuts down its upstreams so an orphaned process does not keep the browser connection alive.
- Handover waits up to 30 seconds for active tool calls. If the previous instance remains busy, the new instance does not forcibly terminate it.

## Tunnel Client bootstrap

When launched by the TD Tunnel Client, the profile command is a quoted Node.js executable followed by the absolute `index.mjs` path. This direct executable-plus-arguments form has passed the live MCP handshake and 34-tool discovery check. The Bridge remains a separate stdio MCP process; keep stdout reserved for MCP protocol messages.