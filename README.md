# Tunnel Dashboard

A local-only Windows dashboard for configuring and operating an OpenAI Tunnel with an embedded Remote MCP Bridge.

## First-time setup on another Windows PC

1. Download the project from GitHub and extract the folder.
2. Install **Node.js 20.19 or newer** (Node.js 22 LTS or newer is recommended). The installer adds Node.js and npm to PATH.
3. Double-click `Start-Dashboard.bat`. On first launch, it installs the Bridge dependencies from the included lockfile with `npm ci`.
4. Open **Overview + Settings**.
5. Create or copy your Tunnel ID from [OpenAI Tunnel settings](https://platform.openai.com/settings/organization/tunnels), paste it into **Tunnel ID**, and save.
6. Create an API Key at [OpenAI API Keys](https://platform.openai.com/api-keys), paste it into **OpenAI API Key**, and save.
7. Click **Start Tunnel**.

After the one-time Node.js prerequisite, the only project settings the user needs to enter are the **Tunnel ID** and **API Key**. The Dashboard creates the per-user Tunnel profile automatically and copies the bundled Tunnel Client into the user's `%APPDATA%` folder on first start. No separate Tunnel Client installation or hand-editing of YAML is required.

## Security and local storage

- The web server listens only on `127.0.0.1:3211`; it is not exposed to the LAN.
- The API Key is encrypted with Windows DPAPI and stored under `%APPDATA%\\TunnelDashboard\\api-key.dpapi` for the current Windows user.
- The API Key is never returned in full to the browser or written to Dashboard activity logs. The Settings field shows a masked preview such as `sk-...JREA`; focusing the field clears the preview so a replacement key can be entered.
- Tunnel ID and the local Bridge command are stored in `%APPDATA%\\tunnel-client\\remote-mcp.yaml`. Existing profiles are backed up before the Dashboard updates their Tunnel ID or MCP command.
- Usage and activity data are stored locally under `%APPDATA%\\TunnelDashboard`.
- Use a separate API Key for each person/device. Do not share API_KEY.txt, `.env` files, DPAPI credential files, or a populated Tunnel profile.

## Start and address

Double-click `Start-Dashboard.bat`. The Dashboard opens at `http://127.0.0.1:3211/ui`.

You can also run `node server.mjs` from this folder after installing the Bridge dependencies.

## Remote MCP Bridge

The Bridge source, launcher, and dependency lockfile are embedded in `remote-mcp-bridge/`. On first launch, `Start-Dashboard.bat` installs its npm dependencies. The Tunnel Client executable is bundled at `remote-mcp-bridge/vendor/tunnel-client/tunnel-client.exe` and is copied to the per-user application folder when **Start Tunnel** is first used.

The embedded Bridge uses the installed Node.js runtime through `BridgeLauncher.exe`. The Dashboard updates the Tunnel profile to launch the Bridge from the extracted project folder. Keep the project folder in a stable location after setup; moving it requires starting the Dashboard again so the Bridge command can be updated on the next Tunnel start.

## Notes

- The project is currently packaged for Windows x64.
- Internet access is required on first launch to install Bridge npm dependencies, and when accessing OpenAI Platform pages.
- The OpenAI API Key must have the permissions required by the selected Tunnel and API usage.
- The Dashboard does not upload or share the local API Key with this repository.

## Automatic startup after Windows sign-in

To start the Dashboard and reconnect the configured Tunnel automatically after signing in to Windows, run `scripts\\Install-AutoStartup.ps1` in PowerShell. The task runs hidden, reuses an existing Dashboard instance, waits for the local API, and starts the Tunnel only when the initial setup is complete. It does not reset Context or open a browser window.

To disable automatic startup, run `scripts\\Uninstall-AutoStartup.ps1`. The normal `Start-Dashboard.bat` launcher remains available for manual startup.
