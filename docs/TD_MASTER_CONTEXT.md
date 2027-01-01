# TD Master Context

> Shared onboarding context for AI assistants and contributors working on Tunnel Dashboard (TD).
> Last verified against the repository: 2027-01-02.
> This document is a concise project map, not a substitute for inspecting the current source code.

## 1. Project identity

**Tunnel Dashboard (TD)** is a local-first Windows control center and AI infrastructure project. Its current foundation manages OpenAI Tunnel connectivity, a Remote MCP Bridge, Serena integration, local tools, usage/activity records, logs, and a shared web/desktop UI.

Long-term direction: evolve this foundation into a provider-independent personal AI platform spanning:
- **Personal AI Server:** provider/model connectivity and a consistent API surface.
- **Personal AI Operating System:** agents, tools, prompts, knowledge, memory and automation.
- **Personal AI Network:** explicitly trusted nodes and secure sharing/routing.

Product principle: **Build Once, Discover Everywhere, Use from Any AI.**

Do not describe planned capabilities as already implemented. The source code and runtime are authoritative.

## 2. Current architecture (repository-grounded)

- `index.html`: shared Dashboard UI and the single source of truth for the web UI.
- `server.mjs`: Node.js ES-module backend; serves the local UI/API and coordinates Tunnel, Bridge, Serena, usage, logs and reconnect behavior.
- `remote-mcp-bridge/`: internal TD module containing the MCP Bridge source, launcher and dependencies. The Bridge runs as a separate stdio MCP process when launched by the Tunnel Client.
- Tunnel Client: the existing client workflow owns the Bridge child-process lifecycle.
- Serena: local code-intelligence MCP upstream, connected through the Bridge; actual availability depends on the machine's installation/configuration.
- `apps/desktop/`: Tauri 2 Windows desktop shell and build area; it reuses the shared Dashboard UI/backend. Verify the specific installed artifact before making installation claims.
- `scripts/`: Windows startup, packaging, watchdog and maintenance scripts.
- Root `AGENTS.md`: mandatory repository-specific development rules.
- `README.md`: installation, operation, architecture, storage and security guidance.

Runtime flow (high level):
`User -> shared UI (browser or Tauri WebView) -> server.mjs -> Tunnel Client -> Node.js remote-mcp-bridge/index.mjs -> local tools and/or Serena upstream`.

Do not manually launch a duplicate Bridge when the Tunnel Client already owns that process.

## 3. Local runtime and data boundaries

The current Dashboard server listens on **127.0.0.1:3211**. Loopback-only binding is an intentional security boundary; do not expose it to LAN/Internet as a shortcut.

Important user-data locations documented by the project:
- `%APPDATA%\\TunnelDashboard`: settings, profiles/registries, usage/session data and logs.
- `%APPDATA%\\tunnel-client`: Tunnel Client profile data.
- `%LOCALAPPDATA%\\TunnelDashboard`: machine-local protected credential material and related files.
- `%USERPROFILE%\\.local\\bin`: local Serena/uv executables may be installed here.

Never commit, print, copy into releases, or ask users to share API keys, populated Tunnel profiles, DPAPI credential files, or other secrets. Credentials are machine/user-specific; do not copy them between PCs.

The repository is Windows x64 focused. A portable release includes a Node.js runtime and Bridge dependencies; verify the current release assets and scripts before giving version-specific installation advice.

### Blood migration status (verified 2027-01-02)

- Root app version is 0.5.9.
- Node.js `server.mjs` and the Node MCP Bridge remain the production runtime.
- Existing Blood native capture and computer-control workers are production components.
- `experiments/blood-runtime/` Phase 1 is complete and verified in isolation; it is not wired into installed TD.
- `experiments/blood-backend/` Phase 2 is partial. Several endpoints are scaffolds/placeholders; full API/SSE parity is not achieved and the service is not production-wired.
- Phases 3–8 are not complete. See root `ROADMAP.md` and the Phase reports for exit gates.

## 4. Existing features and boundaries

The repository documentation describes these as implemented or present in the codebase (the live state still needs verification before making operational claims):
- Shared Dashboard UI and local Node.js backend/API.
- Legacy Default Tunnel lifecycle, health checks, reconnect and watchdog behavior.
- Multi-Tunnel foundation and initial UI; true two-instance live end-to-end concurrency still requires verification; inspect current tests and runtime status.
- Remote MCP Bridge and local MCP tools.
- Serena MCP integration, subject to local installation and workspace configuration.
- Native/local operations including filesystem, PowerShell, desktop and browser automation tools.
- AI provider settings/model discovery for AI Activity use cases; this is **not proof of a complete general-purpose AI runtime or chat platform**.
- AI Activity summaries/interpretations and operational usage/log records. These are not hidden chain-of-thought.
- Windows DPAPI credential protection.
- Tauri 2 shell source/build configuration and portable/installer build scripts; verify each artifact before claiming a release is tested.

Known or planned capabilities that must not be presented as complete without checking current code:
- General-purpose AI Chat and unified model runtime.
- Full Agent Studio, Prompt Studio, Hybrid Memory, Knowledge/RAG and Automation Studio.
- Public/authenticated OpenAI-compatible gateway.
- Secure multi-node network, remote administration and cross-node routing.
- Full concurrent Multi-Tunnel E2E verification and clean-machine installer validation.

For the freshest status, inspect the relevant code, tests, release workflow and recent verified changes.

## 5. Development rules (mandatory)

Read and follow root `AGENTS.md` before editing. Key requirements:
1. Inspect the code and callers touched before writing.
2. Make the smallest complete change; reuse existing patterns and dependencies.
3. Preserve working features, UI IDs, handlers, routes, data and backward compatibility.
4. Keep the shared UI as the single source of truth for browser and Tauri.
5. Keep secrets and per-user runtime data out of source control, logs, browser responses and release archives.
6. Do not change process ownership, Tunnel/Bridge lifecycle, data formats or security boundaries without understanding consequences and testing.
7. Add focused tests/self-checks for non-trivial behavior.
8. Validate syntax, relevant tests, and served UI/API behavior where applicable.
9. Be precise about what was tested and what was not. Never claim visual inspection or runtime verification that did not occur.
10. The project owner has final authority. Do not publish releases or make destructive changes without explicit authorization.

### Ponytail development skill

- Unified project-local skill: `.agents/skills/ponytail/SKILL.md`.
- AI collaborators should read and follow it for coding tasks when the host supports project-local skills.
- Default behavior is **Full**: make the smallest complete change, inspect affected callers and update focused checks/docs as needed.
- Available levels: `/ponytail lite`, `/ponytail full`, `/ponytail ultra`, and `/ponytail off`.
- Read-only actions: `/ponytail review`, `/ponytail audit`, `/ponytail debt`, `/ponytail gain`, and `/ponytail help`.
- Host slash-command support varies. Do not claim a command is available unless verified; the skill file defines the behavior.

## 6. Performance and UX priorities

Keep TD lightweight while retaining functionality:
- Avoid unnecessary polling, duplicate processes, busy loops and redundant rendering.
- Prefer event-driven updates when compatible with existing architecture.
- Bound background work and clean up timers/processes/listeners.
- Measure before optimizing; report CPU/RAM and test conditions when available.
- Inspect UI from the end-user perspective, including refresh/restart behavior.
- Preserve Light Mode and Dark Mode, accessibility, clear loading/error/degraded states and consistent controls.

A degraded Bridge/Serena state is not automatically a reason to stop a healthy Tunnel. Follow existing health/reconnect safeguards and tests.

## 7. Security and privacy invariants

- Default network listener remains loopback-only.
- Never expose the localhost API remotely without a separately designed authentication, authorization, TLS, threat model and security review.
- Never reveal API keys or credential file contents to the renderer or logs.
- Treat external AI providers and MCP tool outputs as separate trust boundaries.
- Require explicit permission/approval for sensitive or destructive actions.
- Do not collect, infer or display hidden model chain-of-thought. Operational activity records and explicitly emitted concise summaries are acceptable.
- Keep local data local by default; any cloud transfer must be intentional and transparent.

## 8. How an AI collaborator should onboard

Before making changes:
1. Read this file, root `AGENTS.md`, `README.md`, and the focused technical documentation relevant to the task.
2. Inspect the current branch, working tree and recent commits.
3. Map the relevant frontend, backend, Bridge, scripts, tests and configuration for the requested task.
4. Distinguish implemented, partial, planned and unverified behavior.
5. Establish a baseline with focused tests before editing when practical.
6. Present a concise architecture/task assessment if the task is broad; do not modify code during an onboarding-only request.

When implementing:
- State the root cause before the fix when debugging.
- Make a focused change and update relevant tests/docs.
- Run the narrowest meaningful tests, then broader checks when appropriate.
- Review the diff for unrelated changes, secrets and compatibility regressions.
- Report changed files, tests run/results, untested areas and remaining risks.

## 9. Collaboration handoff format

For substantial work, leave a concise handoff in the final response or project notes:

- **Task / outcome**
- **Files changed**
- **Behavioral impact**
- **Tests and verification**
- **Not tested / remaining risks**
- **Follow-up needed**

Do not assume another AI's work is disposable. Inspect existing changes and coordinate around the current repository state.

## 10. Source-of-truth order

When sources disagree, use this order:
1. Current source code, tests and actual runtime behavior.
2. Root `AGENTS.md` for development constraints.
3. Current README and focused technical docs.
4. This context file for shared project orientation; validate all status claims against current code and runtime.
5. Older chat history or assumptions.

Update this file when a material architecture, security boundary, core workflow or feature-status change is verified. Keep it concise; put detailed specifications in focused docs and link them here. Never update status based only on an intention or unverified claim.

## 11. Canonical documentation

- `README.md`: user-facing overview and documentation index.
- `ARCHITECTURE.md`: current high-level architecture.
- `ROADMAP.md`: verified implementation and migration status.
- `CONTRIBUTING.md` and `SECURITY.md`: contribution and security expectations.
- `docs/DEVELOPMENT.md`, `docs/BUILD.md`, `docs/TESTING.md`, `docs/RELEASE.md`, and `docs/TROUBLESHOOTING.md`: operational procedures.
- `docs/ai-memory/index.md`: catalog for the existing progressive AI memory store.
