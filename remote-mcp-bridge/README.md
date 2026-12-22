# Remote MCP Bridge - TD internal component

Local stdio MCP server for Windows. The Bridge exposes Windows tools and proxies Serena over stdio.

## Ghost Browser (default)

Browser automation uses Playwright Core with the installed Microsoft Edge browser in headless mode. It launches a dedicated persistent profile under `%APPDATA%\\TunnelDashboard\\ghost-browser-profile` and never attaches to, lists, navigates, or clicks tabs in the user's personal Edge profile. No Edge extension pairing, CDP endpoint, remote-debugging port, or visible browser window is used in the default mode.

The Bridge registers `browser_pairing_info`, `browser_status`, `browser_list_tabs`, `browser_get_page`, `browser_get_elements`, `browser_navigate`, `browser_click`, `browser_type`, and `browser_screenshot` (plus compatibility aliases `browser_tabs` and `browser_fill`). These tools operate only inside Ghost Browser. Password, OTP/MFA, CAPTCHA, and verification fields are blocked. Publishing, messaging, purchasing, following, payment, and account-changing clicks require `confirmed: true` after explicit user approval.

Ghost Browser stores its own cookies and site sessions separately from personal Edge. Sign-in may require a dedicated visible setup workflow in a future update; do not copy the personal Edge profile into Ghost Browser.

## Desktop interaction safety

`desktop_screenshot` remains available as a read-only capture. Desktop interaction tools (`desktop_click`, `desktop_scroll`, `desktop_type_text`, `desktop_keypress`) are enabled by default and can manipulate whichever app currently has focus. Set `TUNNEL_DASHBOARD_ENABLE_DESKTOP_CONTROL=0` to disable them. Desktop actions share one persistent PowerShell 5.1 STA worker (`desktop-worker.ps1`) instead of launching a new PowerShell process for every action. Requests are serialized over a JSON-lines stdin/stdout channel, each action retains a 15-second timeout, and a timed-out or failed worker is stopped and restarted on the next request. The worker is shut down with the Bridge. Screenshot files remain temporary and are removed by the screenshot tool after reading.
## Computer Use MCP tools

The Computer Use module (`computer-tools.mjs`) is enabled by default. Set `TUNNEL_DASHBOARD_ENABLE_DESKTOP_CONTROL=0` to disable Computer Use and the legacy desktop interaction tools. It reuses the existing persistent PowerShell STA worker and does not introduce an AI model, API key, or reasoning loop inside TD. The external MCP client remains responsible for observing returned screenshots, reasoning, and choosing the next action.

A session must be explicitly started with `computer_start` before any Computer Use operation. `computer_stop` blocks further Computer Use actions; `computer_status` reports the session state. The module exposes `computer_screenshot`, `computer_screen_info`, `computer_get_windows`, `computer_focus`, `computer_click`, `computer_move`, `computer_scroll`, `computer_type`, `computer_keypress`, `computer_drag`, and `computer_monitor`. `computer_monitor` is a bounded snapshot operation (1–3 sequential PNG frames), not a persistent video stream. Existing `desktop_*` tools remain available with their original behavior and names.

The worker additionally supports screen/monitor metadata, visible top-level window enumeration, foreground window activation, pointer movement, and drag operations. `computer_type` writes Unicode text to the Windows clipboard and verifies the contents with bounded retries, then dispatches Ctrl+V through Win32 `SendInput` (rather than .NET `SendKeys`). A successful response confirms that the keystrokes were dispatched; it does not independently verify that every target application accepted the pasted text. Use `computer_focus` with a process ID from `computer_get_windows` before typing; Windows can still deny foreground activation in restricted desktop contexts. All actions share the existing serialized worker queue and 15-second per-action timeout. Session state is in-memory and resets when the Bridge restarts.

## Claude support (shared Bridge)

Tunnel Dashboard starts the shared MCP Bridge automatically when the Dashboard backend starts, even if no Tunnel Client session is running. The same Bridge owns the local Claude HTTP endpoint; when a Tunnel Client session starts, the existing Bridge hands over to the Tunnel-managed Bridge, and when all Tunnel sessions stop the Dashboard supervisor starts the standalone Bridge again. This avoids starting a second Edge/Serena process for Claude.

The Bridge keeps its existing STDIO MCP transport for ChatGPT and other local MCP clients, and also starts an authenticated Streamable HTTP endpoint for Claude Connector:

- Local endpoint: `http://127.0.0.1:38472/mcp`
- Health check: `http://127.0.0.1:38472/health`
- Bind address is loopback-only by default. Configure `TUNNEL_DASHBOARD_CLAUDE_HTTP_HOST` only when you intentionally need a different interface.
- The endpoint requires `Authorization: Bearer <token>`. The token is generated once and stored at `%APPDATA%\TunnelDashboard\claude-connector-token.txt`; alternatively set `TUNNEL_DASHBOARD_CLAUDE_TOKEN` before startup.
- Set `TUNNEL_DASHBOARD_CLAUDE_HTTP=0` to disable the HTTP endpoint, or `TUNNEL_DASHBOARD_CLAUDE_HTTP_PORT` to change its port.

### Claude Desktop (local STDIO)

Use the STDIO proxy so Claude Desktop shares the already-running Tunnel Dashboard Bridge instead of starting a second Bridge/Serena/Edge instance. Add this to `%APPDATA%\Claude\claude_desktop_config.json` and adjust the path if the project is installed elsewhere:

```json
{
  "mcpServers": {
    "tunnel-dashboard": {
      "command": "node",
      "args": ["D:\\WATIT\\Downloads\\tunnel-dashboard-main\\remote-mcp-bridge\\claude-stdio-proxy.mjs"]
    }
  }
}
```

Tunnel Dashboard must be running before Claude Desktop connects. The proxy reads the same local token file and forwards MCP calls to the active Bridge over loopback HTTP.

### Claude Connector (remote HTTP)

Claude's custom connector is cloud-hosted, so it cannot reach `127.0.0.1`. Publish the local endpoint through a trusted HTTPS reverse tunnel or HTTPS reverse proxy on port 443, routing to `http://127.0.0.1:38472`. Then in Claude, add a Custom Web connector with the public URL ending in `/mcp`, choose **No sign in**, and add a request header:

`Authorization: Bearer <contents of %APPDATA%\TunnelDashboard\claude-connector-token.txt>`

Never publish the token in a URL, source control, or logs. Keep the reverse tunnel private to the intended hostname and rotate the token if it is exposed. The Bridge itself does not automatically create a public hostname or OAuth authorization server.

## Skills Engine

The Bridge discovers reusable `SKILL.md` guides without copying or modifying them. Search roots are checked in priority order:

1. `<project>/.agents/skills/<skill-name>/SKILL.md`
2. `<project>/skills/<skill-name>/SKILL.md`
3. `<remote-mcp-bridge>/skills/<skill-name>/SKILL.md`
4. `%APPDATA%\\TunnelDashboard\\skills\\<skill-name>\\SKILL.md`

The Bridge exposes four read-only MCP tools:

- `skills_list` — list available Skills and short descriptions.
- `skills_search` — find Skills by name, description, or instruction text.
- `skills_get` — load one Skill's instructions when needed.
- `skills_reload` — clear the in-memory metadata cache and rescan roots.

Discovery is lazy and lightweight: only direct child Skill folders are scanned, `node_modules` and hidden folders are skipped, metadata is cached by file modification time/size, and Skill files are limited to 128 KiB. Skills are read-only; the Bridge does not execute instructions or modify installed Skills. Existing project Skills remain in place.

## Native tools

- `system_info`
- `list_directory`, `read_file`, `write_file`, `create_directory`
- `run_powershell`, `run_powershell_batch`
- `desktop_screenshot` (read-only by default)
- `work_trace`

Filesystem tools can access any drive, folder, and file that the signed-in Windows user account is permitted to access. Windows ACLs still apply; the Bridge does not elevate privileges. This broad access includes sensitive files and credential stores, so review paths and write operations carefully. PowerShell runs as the signed-in user, not elevated. Review commands before execution.

## Serena upstream

At startup, the Bridge starts Serena as a local child-process MCP server over stdio and exposes its tools with the `serena__` prefix. The Bridge remains the MCP host and tool aggregator. If Serena is unavailable, native Bridge and Ghost Browser tools can still be registered.

## Test

```powershell
npm test
```

The smoke test covers STDIO Bridge startup, Ghost Browser tool registration, Claude HTTP authentication and MCP tool calls, and the Claude Desktop STDIO proxy.

## Lifecycle

The Bridge uses a per-user Windows named pipe to let a newer instance ask the previous instance to drain active tool calls and exit. When MCP stdio closes, the Bridge closes its Ghost Browser context and Serena upstream so an orphaned process does not remain.
## Task Runtime and Elicitation

The bridge includes a lightweight persistent task registry stored at `%APPDATA%\\TunnelDashboard\\tasks.json` (or `TUNNEL_DASHBOARD_DATA_DIR`). Tools: `task_create`, `task_list`, `task_get`, `task_update`, and `task_cancel`. Task states are `queued`, `running`, `completed`, `failed`, and `cancelled`, with validated transitions and a bounded history. This registry tracks task lifecycle; it does not execute arbitrary jobs or terminate external processes.

`request_user_input` uses the MCP SDK's modern multi-round-trip `input_required` / embedded Elicitation API. The connected MCP client must support that protocol flow; older clients may list the tool but cannot complete the interactive prompt.
