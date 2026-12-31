# TD Core Map

- Windows x64, local-first application. Project root: the active Tunnel Dashboard (TD) repository checkout.
- Runtime: shared `index.html` UI -> `server.mjs` Node ESM backend -> Tunnel Client -> `remote-mcp-bridge/index.mjs` stdio MCP Bridge -> local tools and/or Serena.
- `remote-mcp-bridge/` is an internal TD subsystem, not a separate dashboard. Tunnel Client owns Bridge child-process lifecycle; never launch a duplicate Bridge alongside it.
- `apps/desktop/` is the Tauri 2 shell. It wraps/reuses the shared Dashboard UI and backend; don't create a second UI or duplicate backend feature implementations.
- `scripts/` owns Windows startup, watchdog and packaging. Backend tests live in `tests/`; Bridge tests live in `remote-mcp-bridge/`.
- User/runtime data and credentials live in AppData/LocalAppData, not the repository. Preserve them; never read, print, copy or commit secrets.
- Security invariants: backend binds to 127.0.0.1:3211; do not expose remotely without a separately approved security design. Unknown port owners must not be killed. Don't restart Tunnel/Bridge or clear usage/session/context data casually.
- Read `AGENTS.md` before edits. Use `.agents/skills/td-source-audit/SKILL.md` to select task-relevant files and exclude dependencies, build output, archives and runtime data.
- Architecture and capability status are documented in `docs/TD_MASTER_CONTEXT.md`; validate claims against current source/runtime.
- For stack/version details read `mem:tech-stack`; for Windows commands and entry points read `mem:suggested-commands`; for code style and architecture conventions read `mem:conventions`; for required completion checks read `mem:task-completion`.
- For progressive-discovery rules and criteria for adding/updating memories, read `mem:memory-maintenance`.
