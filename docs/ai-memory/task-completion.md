# TD Task Completion Checks

- Inspect the final diff for unrelated edits, secrets, credential/runtime data and compatibility regressions.
- For changed Node ESM files, run `node --check <changed-file>`.
- Run the narrowest relevant test first. Root suite: `npm test` from repository root.
- Bridge changes: run focused Bridge test(s), then `npm test` from `remote-mcp-bridge/` when environment permits; distinguish unit feedback tests from live smoke-test requirements.
- For UI/API changes, verify relevant served route/API response on loopback where safe; don't claim visual verification without inspecting the actual UI.
- For desktop shell/build changes, use `scripts/Validate-Desktop.ps1` and build with `scripts/Build-Desktop.ps1` only when dependencies/resources and user-session impact are understood.
- Do not restart a healthy active Tunnel/Bridge merely to activate code unless explicitly planned and approved; identify safe activation boundary first.
- Report exact files changed, commands run and results, what was not checked, and remaining risks. User owns release/publish authorization.
