# Tunnel Dashboard Browser Mode

The current Tunnel Dashboard MCP Bridge uses an isolated, headless Ghost Browser profile powered by Playwright Core. It does not attach to or control the user's personal Microsoft Edge session.

This extension is informational only. It does not need a pairing token, broad website permissions, a background worker, or a local extension polling port.

## Browser tools
Use the MCP tools provided by Tunnel Dashboard:
- `browser_status`, `browser_pairing_info`
- `browser_list_tabs`, `browser_get_page`, `browser_get_elements`
- `browser_navigate`, `browser_click`, `browser_type`, `browser_screenshot`

The browser tools operate only inside the isolated Ghost Browser profile. They do not read or control personal Edge tabs.

## Install or update
1. Open `edge://extensions`.
2. Find **Tunnel Dashboard Edge Control** and choose **Reload**. If it was not loaded from this folder, remove the obsolete copy and use **Load unpacked** to select this `edge-extension` folder.
3. Open the extension popup. It should explain that Ghost Browser is used automatically; no pairing is required.

## Privacy
The extension requests no browser permissions and makes no network requests. Browser access remains in the local MCP Bridge's isolated Ghost Browser implementation.