# Remote MCP Bridge - TD internal component

Local stdio MCP server for Windows. The Bridge exposes Windows tools and proxies Serena over stdio. Browser automation uses the paired Microsoft Edge Extension over a loopback-only HTTP channel; it does not use CDP, remote debugging, Playwright, or a remote browser profile.

## Browser control (Microsoft Edge)

The Bridge registers:
- `browser_pairing_info`, `browser_status`
- `browser_list_tabs`, `browser_get_page`, `browser_get_elements`
- `browser_navigate`, `browser_click`, `browser_type`, `browser_screenshot` (legacy aliases: `browser_tabs`, `browser_fill`)

Load the unpacked extension from `edge-extension` at `edge://extensions`, then pair it using the token returned by `browser_pairing_info`. Full setup and limitations are in `edge-extension/README.md`.

The Bridge listens only on `127.0.0.1:38471`. Requests require the paired extension origin and a persistent random token stored under the user's TunnelDashboard application data directory. The extension uses Edge's tabs, scripting, and captureVisibleTab APIs. Arbitrary JavaScript is not accepted from MCP. Browser typing refuses password, OTP/MFA, CAPTCHA, and verification-code fields. Browser clicks on actions that appear to publish, message, share, follow, purchase, pay, or change account settings require `confirmed: true` after explicit user approval.

## Native tools

- `system_info`
- `list_directory`, `read_file`, `write_file`, `create_directory`
- `run_powershell`, `run_powershell_batch`
- `desktop_screenshot`, `desktop_click`, `desktop_scroll`, `desktop_type_text`, `desktop_keypress`
- `work_trace`

Filesystem tools are restricted to the project and approved user folders. PowerShell runs as the signed-in user, not elevated. Review commands before execution.

## Serena upstream

At startup, the Bridge starts Serena as a local child-process MCP server over stdio and exposes its tools with the `serena__` prefix. The Bridge remains the MCP host and tool aggregator. If Serena is unavailable, native Bridge and Edge tools can still be registered.

## Test

```powershell
npm test
```

The smoke test checks MCP handshake/tool discovery, task tracing, system information, file read/write, path guard, PowerShell, and desktop screenshot. It also verifies that Edge pairing tools are registered. A live Edge round-trip requires loading and pairing the extension.

## Lifecycle

The Bridge uses a per-user Windows named pipe to let a newer instance ask the previous instance to drain active tool calls and exit. When MCP stdio closes, the Bridge closes its local Edge listener and Serena upstream so an orphaned process does not remain.
