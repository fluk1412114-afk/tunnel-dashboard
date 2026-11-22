# Tunnel Dashboard Edge Control

A Manifest V3 Microsoft Edge extension paired to the local Tunnel Dashboard MCP Bridge. It uses Edge Extension APIs (tabs, scripting, captureVisibleTab) and a loopback-only HTTP channel. It does not use CDP, remote debugging, Playwright, or a remote server.

## Install
1. Start/reload the Tunnel Dashboard MCP Bridge after its code update.
2. Call MCP tool `browser_pairing_info` and copy the pairing token.
3. Open `edge://extensions`.
4. Enable **Developer mode** and choose **Load unpacked**.
5. Select this `edge-extension` folder.
6. Open the extension popup, paste the token, and choose **Grant site access & connect**. Approve access to HTTP/HTTPS websites when Edge asks.
7. Call `browser_status`; it should report connected.

## MCP tools
- `browser_status`, `browser_pairing_info`
- `browser_list_tabs`, `browser_get_page`, `browser_get_elements`
- `browser_navigate`, `browser_click`, `browser_type`, `browser_screenshot`

The bridge binds only to 127.0.0.1:38471. The extension asks for optional HTTP/HTTPS site access only after the user clicks the pairing button; this is required for page reading and interaction. A persistent random pairing token is stored in the user's TunnelDashboard application data directory. The extension polls for queued MCP actions and returns results. Page scripts run in the selected tab's isolated extension execution context; arbitrary JavaScript is not accepted from MCP.

## Limits
Browser-internal pages (edge://), extension pages, and some protected pages cannot be scripted. File upload/download automation and multi-frame selection are not included in this first version.
