# Tunnel Dashboard

Local-only web app to edit the `tunnel_id` field in the existing `%APPDATA%\\tunnel-client\\remote-mcp.yaml` profile.

## Start

Double-click `Start-Dashboard.bat` or run `node server.mjs`.
Open http://127.0.0.1:3211.

The server binds only to 127.0.0.1. It reads and writes only the tunnel_id field, backs up the YAML before changes, and never returns API keys or other credentials to the browser. After changing the ID, restart Tunnel Client from the Dashboard so the new ID takes effect.

## Remote MCP Bridge

The Remote MCP Bridge source and dependencies are embedded in `tunnel-dashboard/remote-mcp-bridge/`. It contains 17 built-in tools and proxies the available Serena and Desktop Commander tools. No separate enable button is required. When **Restart Tunnel** is selected, the Dashboard automatically backs up the current Tunnel profile, updates its MCP command to the embedded `remote-mcp-bridge/index.mjs`, and restarts Tunnel Client. The backup is stored beside `remote-mcp.yaml` with a `.bak-bridge-<timestamp>` suffix.

The embedded bridge uses the installed Node.js runtime and its local dependencies; it does not need the original `C:\Project\remote-mcp-bridge` folder after the copy.

## A note from the creator

Welcome! I'm glad you're here, and I hope this project is useful to you. Thanks for giving it a try!

