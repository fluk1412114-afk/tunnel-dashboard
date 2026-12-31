# TD Suggested Commands (Windows)

Run from repository root unless noted.

- Start dashboard: `Start-Dashboard.bat` or `npm start` (runs `node server.mjs`).
- Restart via project script: `Restart-Dashboard.bat`; inspect the script before using during active Tunnel/Bridge work.
- Root tests: `npm test`.
- Bridge tests (from `remote-mcp-bridge`): `npm test` (feedback tests then smoke test; smoke test may require the running Bridge/runtime environment).
- Bridge syntax check: `node --check index.mjs` (from Bridge directory); apply `node --check <file>` to changed ESM files.
- Portable package: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\Build-Portable.ps1`.
- Desktop installer: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\Build-Desktop.ps1`.
- Desktop validation: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\Validate-Desktop.ps1`.
- Use PowerShell commands for Windows-specific operations; don't assume Bash utilities or Unix path semantics. Use `Get-ChildItem`, `Select-String`, and `Get-Content` when needed.
- Avoid restarting the live Dashboard or Tunnel Client as a test shortcut; understand process ownership and active-session impact first.
