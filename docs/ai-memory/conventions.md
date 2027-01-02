# TD Conventions

- Follow root `AGENTS.md` ("Tunnel Dashboard Agent Guidelines"): smallest complete diff, existing architecture/patterns, no speculative abstractions or dependencies.
- Before edits inspect task code, callers, tests, fixtures, configuration, exports and user-visible compatibility. Search callers before changing shared functions.
- Use ESM imports/exports and existing Node patterns. Keep changes backward-compatible unless the requested behavior requires otherwise.
- Shared web UI lives in root `index.html`; Tauri must reuse it. Do not fork desktop UI or duplicate backend lifecycle logic.
- Bridge MCP tools are registered in `remote-mcp-bridge/index.mjs` and focused modules such as `computer-tools.mjs`; follow actual registration and call paths.
- Desktop automation uses a persistent PowerShell 5.1 STA worker (`desktop-worker.ps1`) with serialized JSON-lines requests. Preserve queueing, timeout, worker cleanup and process ownership semantics.
- Computer Use requires explicit session lifecycle. Physical user input / emergency handoff must preempt queued AI actions; don't weaken safety guards.
- Clipboard writes use Unicode text, bounded retries and read-back verification before paste. Focus activation can be denied by Windows; report actual outcomes rather than assume focus.
- Screen streaming, feedback captures and desktop actions share worker/capture resources; avoid capture contention and ensure stream pause/resume and cleanup.
- Keep operational telemetry separate from hidden model reasoning. Redact secrets in logs and tool results.
- Add a focused test or assert-based self-check for non-trivial logic. Update docs only when durable behavior/contracts change.
- Never claim visual/runtime verification that was not actually performed; state tests, gaps and risks.
- Before installing, upgrading, or reinstalling the desktop app (NSIS/Tauri), stop all running TD processes: tunnel-dashboard.exe, its backend, Bridges, Tunnel Clients, Blood workers, and Tray controllers. Never install over a running TD.
