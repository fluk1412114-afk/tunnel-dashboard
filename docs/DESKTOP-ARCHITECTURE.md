# Tunnel Dashboard Windows Desktop

## Product shape

The Windows Desktop app is a Tauri 2 shell around the existing Dashboard UI. It deliberately reuses the existing Node.js backend and its HTTP/SSE APIs instead of implementing Tunnel, Bridge, Serena, usage, or process management a second time.

## Startup

1. Tauri enforces a single desktop instance.
2. The frontend invokes `ensure_backend`; overlapping frontend attempts are ignored.
3. Rust serializes backend checks and startup under one mutex so repeated calls cannot race a second process launch.
4. Rust reuses a healthy `/healthz` response for the expected app version, or a recognized legacy `/api/status` response.
5. If no backend is running and port 3211 is occupied by an unrecognized process, startup stops with a diagnostic. It never kills an unknown process or starts a duplicate server.
6. If the port is free, Rust starts the bundled Node.js runtime with the packaged `server.mjs`, writes stdout/stderr to the user's `%APPDATA%\TunnelDashboard` folder, and waits up to 30 seconds for either supported health response.
7. The desktop window loads the existing `/ui` page in a WebView iframe. Its API and SSE calls remain same-origin with the loopback server.

## Data and upgrade compatibility

- The backend continues using the established `%APPDATA%\TunnelDashboard`, `%APPDATA%\tunnel-client`, and `%LOCALAPPDATA%\TunnelDashboard` locations.
- Credentials, Tunnel profiles, Multi-Tunnel registry, Serena project selection, usage history, and logs are not bundled in the installer.
- The installer bundles the Node.js runtime, backend source, Bridge source, and Bridge dependencies as application resources.
- Updating the Desktop application replaces program resources only. It does not migrate or clear user data.
- Keep the application identifier stable (`com.tunneldashboard.desktop`) so Windows installer upgrades target the same app.

## Background behavior

The Node.js backend is intentionally left running when the Desktop window closes. This preserves the existing Dashboard's Auto Reconnect and active Tunnel/Bridge processes. Reopening the Desktop app reuses the healthy backend. The Dashboard can also be opened at `http://127.0.0.1:3211/ui`.

## Build

Run from the project root:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\Build-Desktop.ps1
```

The script first builds and validates the portable backend package, stages it as a Tauri resource, installs the Desktop frontend dependencies, generates Windows icons, builds the frontend, and creates NSIS/MSI installers.

Required build tools: Node.js/npm, Rust toolchain (rustup/cargo), and the Windows C++ build tools required by Tauri. The target machine does not need Node.js because the Node.js 22 LTS runtime is bundled.

## Known operational boundary

If an older Dashboard process already owns port 3211, the Desktop app reuses it only if its health endpoint identifies the expected build. Otherwise it reports the conflict and leaves that process untouched; close the old Dashboard normally before retrying.
