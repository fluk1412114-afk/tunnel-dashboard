# Tunnel Dashboard

A local-only Windows dashboard for configuring and operating an OpenAI Tunnel with an embedded Remote MCP Bridge.

## First-time setup on another Windows PC

1. Download the latest `TunnelDashboard-Windows-x64-Node22-*.zip` from the GitHub Releases page and extract the entire folder.
2. Double-click `Start-Dashboard.bat`. The release package includes its own portable Node.js runtime and preinstalled Remote MCP Bridge dependencies; no separate Node.js installation is required.
3. Open **Overview + Settings**.
4. Create or copy your Tunnel ID from [OpenAI Tunnel settings](https://platform.openai.com/settings/organization/tunnels), paste it into **Tunnel ID**, and save.
5. Create an API Key at [OpenAI API Keys](https://platform.openai.com/api-keys), paste it into **OpenAI API Key**, and save. Use the API Key assigned for this device.
6. Click **Start Tunnel**.

Keep the extracted application folder in a stable location. Each Windows PC stores its API Key locally using Windows DPAPI and must be configured with its own Tunnel ID and API Key. Do not copy a configured credential file or Tunnel profile from another PC.

For developers running directly from a source checkout, Node.js 22 LTS (or newer supported Node.js 22 release) and npm are still required; `Start-Dashboard.bat` can use the system installation as a fallback.

## Security and local storage

- The web server listens only on `127.0.0.1:3211`; it is not exposed to the LAN.
- The API Key is encrypted with Windows DPAPI (`LocalMachine`) and stored under `%LOCALAPPDATA%\\TunnelDashboard\\api-key.dpapi`. This keeps each Windows installation’s credential local to that device instead of roaming with `%APPDATA%`.
- New credential files use the `TDAPI2:` Base64 envelope around machine-bound DPAPI-protected bytes. The LocalAppData folder inherits the current Windows user’s local profile permissions; do not copy credential files to another PC.
- Existing `%APPDATA%\\TunnelDashboard\\api-key.dpapi` credentials using the older `TDAPI1:` (`CurrentUser`) or `ConvertFrom-SecureString` format are migrated to the new machine-local store when they can be decrypted on the original device. If the old file came from another PC and cannot be decrypted, enter and save that device’s own API Key in Dashboard Settings.
- The API Key is never returned in full to the browser or written to Dashboard activity logs. The Settings field shows a masked preview such as `sk-...JREA`; focusing the field clears the preview so a replacement key can be entered.
- Tunnel ID and the local Bridge command are stored in `%APPDATA%\\tunnel-client\\remote-mcp.yaml`. Existing profiles are backed up before the Dashboard updates their Tunnel ID or MCP command.
- Usage and activity data are stored locally under `%APPDATA%\\TunnelDashboard`.
- Use a separate API Key for each person/device. Do not share API_KEY.txt, `.env` files, DPAPI credential files, or a populated Tunnel profile.

## Start and address

Double-click `Start-Dashboard.bat`. The Dashboard opens at `http://127.0.0.1:3211/ui`.

You can also run `node server.mjs` from this folder after installing the Bridge dependencies.

## Remote MCP Bridge

The Bridge source, launcher, and dependency lockfile are embedded in `remote-mcp-bridge/`. The portable release ZIP includes the Bridge npm dependencies, so it does not need to install them on first launch. A source checkout without `node_modules` installs the dependencies through `Start-Dashboard.bat`. The Tunnel Client executable is bundled at `remote-mcp-bridge/vendor/tunnel-client/tunnel-client.exe` and is copied to the per-user application folder when **Start Tunnel** is first used.

The embedded Bridge uses the portable Node.js runtime shipped in the `runtime/` folder through `BridgeLauncher.exe`. The launcher inherits the Dashboard's PATH, which is prepended with the bundled runtime path. The release ZIP also includes the Bridge's installed `node_modules`, so first launch does not need npm or a Node.js installation. The Dashboard updates the Tunnel profile to launch the Bridge from the extracted project folder. Keep the project folder in a stable location after setup; moving it requires starting the Dashboard again so the Bridge command can be updated on the next Tunnel start.

## Notes

- The project is currently packaged for Windows x64.
- The portable release is built for Windows x64 and includes Node.js plus the Bridge dependencies. Internet access is not needed to install those components on the target PC; internet access is still required to connect to OpenAI services and access Platform pages.
- Developers can generate a fresh portable ZIP with `powershell -ExecutionPolicy Bypass -File scripts\\Build-Portable.ps1`. The build downloads the latest Node.js 22 LTS Windows x64 ZIP, installs Bridge dependencies, assembles the release folder, and writes a SHA-256 checksum next to the ZIP.
- The OpenAI API Key must have the permissions required by the selected Tunnel and API usage.
- The Dashboard does not upload or share the local API Key with this repository.

## Automatic startup after Windows sign-in

To start the Dashboard and reconnect the configured Tunnel automatically after signing in to Windows, run `scripts\\Install-AutoStartup.ps1` in PowerShell. The task runs hidden, reuses an existing Dashboard instance, waits for the local API, and starts the Tunnel only when the initial setup is complete. It does not reset Context or open a browser window.

To disable automatic startup, run `scripts\\Uninstall-AutoStartup.ps1`. The normal `Start-Dashboard.bat` launcher remains available for manual startup.
