# Tunnel Dashboard — Master Blueprint v1.0

**Product:** Tunnel Dashboard (TD)
**Document status:** Baseline architecture and product plan
**Version:** 1.0
**Date:** 2026-11-23
**Product direction:** AI-first · Tunnel-powered · Local-first · Open Source

> This blueprint is grounded in the repository at `D:\WATIT\Downloads\tunnel-dashboard-main` as inspected on 2026-11-23. It separates verified implementation from target capabilities. It is a planning document; it does not authorize a rewrite or migration by itself.

---

## 1. Executive summary

Tunnel Dashboard evolves from a local Windows control center for OpenAI Tunnel, Remote MCP Bridge and Serena into a **Unified Personal AI Platform**.

The product is organized around three connected pillars:

1. **Personal AI Server** — provider and model connectivity, local/cloud inference, a consistent API surface, and AI interaction.
2. **Personal AI Operating System** — agents, prompts, memory, knowledge, tools, automation and resource governance.
3. **Personal AI Network** — secure multi-node connectivity, model/tool sharing, remote administration and cross-node routing.

The implementation strategy is evolutionary. The current Node.js Dashboard backend, browser UI, MCP Bridge, Tunnel Client lifecycle, Serena integration, per-user data and Tauri shell remain the foundation. New capabilities are introduced behind stable interfaces and feature flags where appropriate. Existing profiles, credentials, logs, usage records, URLs and API behavior must remain compatible throughout migration.

### Product outcome

A user can run a private AI environment on their own Windows machine, connect cloud and local model providers, use agents and tools, retain controlled local knowledge, and optionally connect trusted devices/nodes through explicit secure networking — without requiring a hosted TD account or surrendering control of their data.

### Non-goals for v1 foundation

- Replacing the existing working Tunnel Client or MCP stdio lifecycle without measured justification.
- Rewriting the current shared UI into a second desktop-only frontend.
- Exposing the current localhost API directly to LAN or Internet.
- Automatically synchronizing credentials, memory or private data between devices.
- Requiring PostgreSQL or a vector database for a single-user installation.
- Shipping unfinished Agent, RAG or multi-node features as if they were already implemented.

---

## 2. Product vision and core principles

| Principle | Product rule |
|---|---|
| AI-first | AI capabilities are first-class workflows, not an add-on page. |
| Tunnel-powered | Tunnel connectivity is a supported remote-access path, not a reason to route local operations over the network. |
| Local-first | The local node remains useful offline and owns its configuration, credentials and private data. |
| Open Source | Core functionality, interfaces, build/release process and governance are inspectable and reproducible. |
| Desktop Installer First | A normal Windows user installs and launches TD without installing Node.js or Rust. |
| Windows First, Cross-platform Ready | Windows is the first supported production target; OS-specific operations stay behind adapters. |
| Hybrid Modular | A modular monolith and well-defined process boundaries first; split services only when operational evidence requires it. |
| Lightweight Core | Keep the always-on backend small; heavy models, embeddings and optional services are external or on-demand. |
| Simple + Advanced | Safe defaults for everyday users; detailed controls for advanced users. |
| Stable + Beta + Development | Release channels have explicit support and data-compatibility expectations. |

### Architectural invariants

1. The existing web Dashboard UI remains the single source of truth. Tauri hosts the same UI; do not fork the product experience.
2. The existing backend remains authoritative for Tunnel, Bridge, Serena, usage, logs and process lifecycle.
3. The Bridge remains an internal TD module and a separate stdio MCP process where the Tunnel Client requires that transport.
4. Local filesystem, desktop and OS operations execute locally; they are not needlessly proxied through a remote node.
5. Secrets never enter browser-readable configuration, logs, telemetry, source control or portable release archives.
6. One Tunnel instance must not be able to stop, restart, overwrite or erase another instance's state.
7. Data migrations are additive, backed up, versioned and reversible wherever practical.
8. No network listener is exposed beyond loopback until node identity, authentication, authorization, TLS and threat-model reviews are complete.

---

## 3. Current repository baseline

This section records what was visible in the repository during inspection. It is not a claim that every path was exercised live.

### 3.1 Implemented or present in the codebase

| Area | Current implementation | Status / boundary |
|---|---|---|
| Dashboard UI | Root `index.html`, shared by browser and Tauri WebView | Implemented; UI is a single shared source |
| Local backend | Root `server.mjs`, Node.js ESM, HTTP API and live log stream | Implemented; binds to `127.0.0.1:3211` |
| Tunnel lifecycle | Existing Tunnel Client integration, start/stop/restart, health checks, reconnect and watchdog scripts | Implemented for Legacy Default |
| Multi-Tunnel | `multi-tunnel.mjs`, registry, per-instance profiles/ports/PIDs/logs/status/credentials and initial UI | Core and initial UI present; true concurrent two-Tunnel end-to-end verification remains outstanding |
| Remote MCP Bridge | `remote-mcp-bridge/index.mjs`, MCP server and local tools | Implemented as internal module/process |
| Serena | Local Serena executable attached over MCP stdio; upstream tools are dynamically registered with `serena__` prefix | Implemented; local installation/project context required |
| Native tools | Local OS, filesystem, PowerShell, desktop and dedicated browser automation tools | Implemented; local execution boundary |
| AI provider settings | Provider catalogue includes OpenAI, Groq, OpenRouter, DeepSeek, Mistral, Together, Gemini, LM Studio and custom OpenAI-compatible endpoint | Provider configuration/model discovery and protected keys exist for AI Activity; this is not yet a complete general AI runtime or chat platform |
| AI Activity | Optional provider-backed summarization/interpretation of selected MCP activity, with cache and redaction | Implemented as an activity feature; not private chain-of-thought |
| Usage and logs | JSONL activity/usage/API-request records, session usage, latency summaries and live stream | Implemented; operational data stored in user profile |
| Credential protection | Windows DPAPI-protected Tunnel and AI provider credentials | Implemented; machine/user migration formats exist |
| Windows Desktop | Tauri 2 shell, single-instance behavior, bundled Node runtime/backend and shared Dashboard WebView | Source and build configuration present; verify installer/release channel per release |
| Packaging | Portable ZIP and Desktop NSIS/MSI build scripts | Implemented build workflows; reproducible clean-machine verification remains a release gate |
| Tests | Root Node tests for Multi-Tunnel, AI settings and live reasoning; Bridge smoke/browser tests | Present; coverage does not yet prove full end-to-end multi-node behavior |

### 3.2 Current architecture and runtime flow

```mermaid
flowchart TD
  User[User] --> UI[Shared Dashboard UI: index.html]
  Desktop[Tauri 2 Desktop Shell] --> UI
  Browser[Local Browser] --> UI
  UI --> API[Node.js Backend: server.mjs]
  API --> Store[(AppData / LocalAppData)]
  API --> Tunnel[Tunnel Client]
  Tunnel --> Bridge[Remote MCP Bridge: stdio]
  Bridge --> Native[Local OS / Files / PowerShell / Desktop / Browser]
  Bridge --> Serena[Serena MCP upstream]
  API --> AI[Configured AI Provider Endpoint]
  API --> Logs[Usage / Activity / Live Logs]
```

Important process ownership: the backend coordinates the Tunnel Client; the Tunnel Client launches the Bridge as an MCP stdio child; the Bridge attaches the local Serena upstream. Do not manually start a second Bridge instance while the Tunnel Client owns the configured process.

### 3.3 Current storage boundary

- `%APPDATA%\TunnelDashboard`: operational settings, profiles/registries, usage, session state and logs.
- `%APPDATA%\tunnel-client`: legacy Tunnel Client profile.
- `%LOCALAPPDATA%\TunnelDashboard`: machine-local DPAPI credential material and protected AI provider key files.
- `%USERPROFILE%\.local\bin`: local Serena and uv executables.
- Project repository: application source, docs, scripts and build metadata — not user secrets or runtime user data.

The current storage is primarily files (JSON, JSONL, YAML and DPAPI-protected blobs), not SQLite/PostgreSQL/Vector DB. Any future database adoption must preserve and migrate these stores; it must not assume a clean installation.

### 3.4 Known gaps to carry forward

- Multi-Tunnel live concurrency and process isolation require a real two-instance end-to-end test.
- General-purpose AI Chat, unified model runtime, public OpenAI-compatible API gateway, Agent Studio, Prompt Studio, Hybrid Memory, Knowledge/RAG, Automation Studio, Resource Manager and cross-node network are target capabilities, not verified complete modules.
- Current AI provider configuration is not proof of a complete model lifecycle abstraction (streaming, tool calls, embeddings, structured output, capability negotiation and provider failover).
- Current localhost binding is a security boundary, not a remote-access security design. LAN/Internet exposure requires a separate security phase.
- No database or distributed registry is currently established as the source of truth.
- Current root package is private; open-source license, contribution policy, security disclosure process and release governance must be deliberately selected before public release.

---

## 4. Functional product architecture

### 4.1 Pillar A — Personal AI Server

| Module | Responsibility | Foundation / target |
|---|---|---|
| AI Provider Hub | Provider adapters, endpoint validation, credential references and health | Provider settings exist; normalize as a reusable service |
| Model Registry | Canonical model IDs, provider model IDs, capabilities, context limits, pricing/metadata where available | Target |
| Model Runtime | Chat/completions, streaming, structured output, tool calls, embeddings and cancellation | Target; avoid provider-specific logic leaking into UI |
| Model Management | Local model discovery, endpoint health, load/unload where supported, resource visibility | Target; initially integrate LM Studio and compatible local endpoints |
| AI Chat | Conversation UI, streaming, tool approval, attachments and conversation history | Target |
| OpenAI-Compatible Gateway | Authenticated local API with compatible chat/completions and later embeddings endpoints | Target; must be opt-in and secured |
| External App API | Stable API keys/scopes, usage limits and endpoint docs for trusted local apps | Target |
| Routing & Fallback | Select model by task/capability, user preference, health and cost policy | Target after provider/runtime contracts stabilize |

**Provider adapter contract:** provider ID, endpoint, secret reference, supported operations, model discovery, request/response normalization, streaming, cancellation, error classification, retry safety and health check. Never pass raw secrets to the renderer.

### 4.2 Pillar B — Personal AI Operating System

| Module | Responsibility | Foundation / target |
|---|---|---|
| Agent Studio | Define agent identity, instructions, model policy, tools, memory scopes and permissions | Target |
| Prompt Studio | Versioned prompts, variables, templates, testing and publishing | Target |
| Hybrid Memory | Explicit user facts/preferences, session memory and searchable long-term memory with provenance and deletion controls | Target |
| Knowledge Hub | Import files/URLs, parse, index, tag, update and delete knowledge sources | Target |
| RAG Engine | Chunking, embeddings, retrieval, reranking, citations and access filtering | Target |
| Tool Ecosystem | MCP server/client catalog, local tools, permissions and tool health | Bridge is foundation; registry/approval UX target |
| Automation Studio | Event triggers, schedules, conditions, action graph, retries and run history | Target |
| Resource Manager | CPU/RAM/GPU/disk/process visibility and model resource policies | Target |
| Audit & Activity | Explainable records of actions, tool calls, approvals and outcomes | Existing logs are foundation; formal audit policy target |

Memory must not be silently inferred from arbitrary private content. Users need visibility, provenance, scope, export and deletion. Keep model reasoning private; expose only concise summaries explicitly produced by the application.

### 4.3 Pillar C — Personal AI Network

| Module | Responsibility | Foundation / target |
|---|---|---|
| Node Identity | Stable node ID, device name, keys, trust state and revocation | Target |
| Multi-Node Registry | Add/approve/revoke nodes, capabilities, version and health | Target |
| Network Transport | LAN discovery and explicit Tunnel-backed remote connectivity | Tunnel is current foundation; node protocol target |
| Unified Model Registry | Aggregate model capabilities across trusted nodes | Target |
| Model Sharing | Explicitly expose selected models with quotas and scopes | Target |
| Tool Sharing | Publish selected MCP tools/services to trusted nodes | Target |
| Cross-Node Routing | Route task to local or remote node with policy and fallback | Target |
| Remote Dashboard | Read/control permitted nodes with role-based scopes and audit | Target; never reuse unauthenticated localhost API as remote API |
| Sync & Replication | Optional sync of selected non-secret configuration/knowledge | Target; opt-in, conflict-aware and encrypted |

A node is a trust boundary. A network connection does not automatically grant access to all files, models, tools, prompts or memories on that node.

---

## 5. Target system architecture

### 5.1 Recommended shape: modular monolith + isolated workers

Start with a modular Node.js backend and the existing Bridge process boundary. Use internal service interfaces and event contracts; do not prematurely split into many independently deployed services.

```mermaid
flowchart TB
  subgraph Client[Presentation]
    Web[Shared Web UI]
    Tauri[Tauri Desktop Shell]
    Ext[Trusted External Clients]
  end
  subgraph Core[Local TD Core]
    API[Local API / Gateway]
    Auth[Identity & Policy]
    Config[Config / Registry]
    AI[AI Orchestrator]
    Agent[Agent & Workflow Runtime]
    Memory[Memory / Knowledge Service]
    TunnelMgr[Tunnel & Node Manager]
    Audit[Audit / Usage / Events]
  end
  subgraph Workers[Execution Boundary]
    Provider[Cloud / Local Provider Adapters]
    MCP[MCP Bridge]
    Serena[Serena Upstream]
    Jobs[Background Job Worker]
  end
  subgraph Data[Local Data]
    SQLite[(SQLite metadata)]
    Files[(Files / blobs / JSONL migration)]
    Secrets[DPAPI / OS Secret Store]
    Vector[(Optional vector index)]
  end
  Web --> API
  Tauri --> Web
  Ext --> API
  API --> Auth
  API --> AI
  API --> Agent
  API --> Memory
  API --> TunnelMgr
  API --> Audit
  AI --> Provider
  Agent --> MCP
  MCP --> Serena
  Core --> SQLite
  Core --> Files
  Core --> Secrets
  Memory --> Vector
  Jobs --> Agent
```

### 5.2 Module boundaries

- **Presentation:** rendering, navigation, local state and user interaction only. No secret handling or process ownership.
- **API/Application:** request validation, authorization, orchestration and backward-compatible route adapters.
- **Domain modules:** AI, providers, models, agents, memory, knowledge, tools, automation, nodes, tunnels, usage and audit.
- **Infrastructure adapters:** filesystem, SQLite, DPAPI, OS process, HTTP, MCP stdio, Tunnel Client and provider SDK/protocol.
- **Workers:** long-running model/embedding/indexing/automation tasks with cancellation, bounded concurrency and durable job state.

Each domain module should own its validation and persistence contract. Cross-module communication should use explicit service interfaces or versioned internal events, not imports of private implementation details.

### 5.3 API strategy

1. Preserve current routes such as `/api/status`, `/api/tunnels`, `/api/ai/status`, `/api/usage`, `/api/logs`, and legacy Tunnel controls during transition.
2. Add versioned routes for new domains (for example `/api/v1/providers`, `/api/v1/models`, `/api/v1/agents`, `/api/v1/nodes`).
3. Keep browser UI APIs private to the local app; publish a separate documented gateway surface for external clients.
4. Define request IDs, structured errors, pagination, idempotency for mutating operations and cancellation for long-running tasks.
5. Add schema validation at every trust boundary and contract tests for stable public APIs.
6. Do not advertise an endpoint as OpenAI-compatible until compatibility tests cover the declared endpoint subset.

### 5.4 Event model

Use internal typed events for status, job progress, usage, audit and node health. The existing live-log stream can remain the first UI transport; later use a versioned event envelope over SSE or WebSocket only if bidirectional communication is required.

Suggested event envelope: `eventId`, `eventType`, `schemaVersion`, `occurredAt`, `sourceNodeId`, `correlationId`, `payload`. Do not put credentials, raw prompts, full tool results or private reasoning in general telemetry.

---

## 6. Data and database architecture

### 6.1 Evolution path

| Stage | Storage | Use |
|---|---|---|
| Current | JSON, JSONL, YAML, DPAPI blobs and files | Preserve existing live data |
| Local platform foundation | SQLite + migrations | Transactional metadata, conversations, provider/model registry, agents, prompts, jobs, node registry and audit indexes |
| Knowledge | File/blob store + SQLite metadata | Original documents, parsed text, chunks, provenance and access rules |
| Vector retrieval | Pluggable local vector index | Embeddings and similarity search; select implementation after workload benchmark |
| Multi-node / team deployment | PostgreSQL | Optional central metadata store for multi-user or shared server deployments; not required for single-user Windows |

Do not install PostgreSQL or a vector database into the default desktop footprint merely because the architecture supports them.

### 6.2 Data ownership

| Data class | Authoritative owner | Default location/policy |
|---|---|---|
| App config | Local node | SQLite/config files under user profile |
| Provider credentials | OS-protected secret adapter | DPAPI on Windows; never SQLite plaintext |
| Tunnel credentials | Per-instance secret reference | Existing DPAPI store until a verified migration |
| Model/provider metadata | Local registry | SQLite |
| Conversations | Local node | SQLite; user-controlled retention/export |
| Prompts/agents/workflows | Local node | SQLite + version history |
| Knowledge originals | Local file store | User-selected directories or managed content store |
| Embeddings/vector index | Local node | Rebuildable index; source documents remain authoritative |
| Usage/audit | Local append/event store + indexed metadata | Retention and redaction policy |
| Node trust keys | OS-protected secret adapter | Per-node key material, revocable |
| Cache/temp | Runtime | Bounded, disposable and never authoritative |

### 6.3 Data rules

- Every persistent record has stable ID, created/updated timestamps and schema version.
- Use transactions for multi-record state changes; use atomic file replacement for legacy file stores.
- Migrations are numbered, repeatable only when safe, logged and tested against copies of real legacy fixtures.
- Backups precede destructive schema changes. Provide restore and export paths.
- Deleting a knowledge source must also invalidate its chunks/embeddings and cached retrieval references.
- Memory and conversation deletion must define treatment of backups, derived indexes and remote replicas.
- Use instance IDs (UUIDs) for filesystem namespaces; never use user-provided Tunnel IDs or names as raw paths.
- Separate secrets from metadata. Database encryption alone does not replace OS secret protection.
- Avoid storing raw prompt/tool payloads by default in activity logs; store minimal redacted metadata unless the user opts in.

### 6.4 Database decision

**Recommendation:** SQLite is the default embedded database for the local-first desktop product. Keep PostgreSQL as an optional deployment profile for multi-user/server scenarios. Keep vector search behind an adapter and choose a local implementation only after retrieval quality, memory footprint, backup and Windows packaging tests.

---

## 7. Security architecture

### 7.1 Threat model

Protect against accidental secret disclosure, malicious or compromised local web content, untrusted MCP tools, compromised provider endpoints, hostile LAN clients, stolen device/profile data, unsafe agent actions, prompt injection from knowledge sources and compromised remote nodes.

### 7.2 Security layers

1. **Local boundary:** keep the default backend bound to loopback. Validate Host/Origin and request size; apply CSRF protections where browser cookies or ambient authority are used.
2. **Authentication:** local app access may use a local session/bootstrap mechanism; external API access must use revocable scoped API keys or device identity. Never assume localhost is sufficient authentication once browser attack surfaces exist.
3. **Authorization:** permissions are explicit per user, agent, tool, node, resource and action. Default deny for remote and destructive operations.
4. **Secrets:** Windows DPAPI now; introduce a cross-platform secret-provider interface later (Windows DPAPI, macOS Keychain, Linux Secret Service/libsecret). Redact secrets from errors, logs and AI prompts.
5. **Transport:** TLS for networked node/API traffic; mutual authentication or signed node identity for node-to-node links. Tunnel transport does not replace application authorization.
6. **MCP/tool execution:** tool allowlists, per-tool risk labels, approval gates for destructive/high-impact actions, argument validation, execution timeout, output limits and audit trail.
7. **Agent safety:** least-privilege tool grants, bounded steps/tokens/time/cost, user approval for external side effects, and explicit separation between untrusted retrieved text and system instructions.
8. **Data protection:** per-node isolation, backup protection, retention controls, export/delete controls and encryption in transit.
9. **Supply chain:** pinned lockfiles, dependency scanning, signed release artifacts, SBOM, provenance and reproducible build checks.
10. **Updates:** signed installers and a rollback path; update application binaries without overwriting user data.

### 7.3 Network exposure gates

Do not enable LAN or Internet binding until all are true:

- Authentication and scoped authorization are implemented and tested.
- Node enrollment and revocation are implemented.
- TLS and key rotation are designed.
- CORS, CSRF, Host-header and request-smuggling considerations are reviewed.
- Rate limits, body limits, timeouts and audit logging are in place.
- Remote actions have explicit approval policy and clear UI identity.
- Security review and adversarial tests pass.

### 7.4 Privacy rules

- No hidden chain-of-thought capture, inference or display.
- AI Activity is an operational audit/summary feature, not a reasoning transcript.
- No telemetry by default that sends prompts, documents, secrets or tool results outside the node.
- Cloud providers receive only the data needed for the user-selected operation; disclose provider and data path.
- Memory creation, sync, sharing and deletion are user-visible and controllable.

---

## 8. UI/UX structure and navigation

### 8.1 Information architecture

Keep the current shared Dashboard UI and evolve navigation progressively.

| Primary area | Sections |
|---|---|
| **Home / Overview** | Node health, Tunnel/Bridge/Serena status, quick actions, recent activity |
| **AI Workspace** | Chat, conversations, model selector, tool approvals |
| **Models & Providers** | Provider connections, credentials, model catalog, local runtime status |
| **Agents** | Agent Studio, agent library, permissions, run history |
| **Knowledge & Memory** | Sources, collections, indexing, memory review, retrieval tests |
| **Tools** | MCP servers, local tools, tool permissions, connection status |
| **Automations** | Workflows, triggers, schedules, execution history |
| **Network** | Nodes, trust, tunnels, model/tool sharing, routing |
| **Usage & Activity** | Token/cost usage, latency, audit timeline, live logs |
| **Settings** | General, appearance, security, storage, backups, updates, advanced diagnostics |

### 8.2 UX rules

- Keep Home understandable without reading technical logs.
- Use progressive disclosure: basic controls first, advanced diagnostics on demand.
- Always show the active node and active Tunnel/instance context before an operation.
- Confirm destructive actions with target identity and consequence; never use vague “Are you sure?” dialogs.
- Show provider/model, data destination and whether a request leaves the device before sending sensitive content.
- Show tool permission and approval state before agent execution.
- Show degraded states distinctly from stopped states; do not restart a healthy Tunnel just because a downstream Bridge is still initializing.
- Maintain keyboard accessibility, responsive layouts, readable Light/Dark themes and clear empty/error/loading states.
- Do not expose API keys or credential file contents in UI; show masked metadata only.

### 8.3 Migration of current navigation

Retain existing Overview + Settings and Usage Monitor + Terminal concepts during early phases. Introduce new sections without removing established controls. The legacy Tunnel card remains available until Multi-Tunnel parity and compatibility acceptance tests pass.

---

## 9. Development roadmap and release gates

Phases are ordered by dependency and risk, not by calendar estimate. Each phase ends with a review and explicit acceptance gate.

### Phase 0 — Baseline, documentation and safety (now)

**Deliverables**
- Master Blueprint and module inventory.
- Current behavior/API/data inventory and test baseline.
- Feature status labels: implemented, partial, planned, deferred.
- Compatibility checklist and data backup/restore plan.

**Acceptance**
- Existing app starts and existing core tests pass on the baseline.
- No application runtime behavior is changed by this documentation phase.
- Known gaps and owners are recorded.

### Phase 1 — Stabilize the existing platform

**Deliverables**
- Multi-Tunnel end-to-end concurrency test with two real configured instances.
- Process ownership/isolation tests, including restart, failure and stale PID cases.
- Contract tests for current API routes and legacy aliases.
- Startup/watchdog/reconnect regression suite.
- Portable and Tauri installer smoke tests on a clean Windows account/VM.

**Acceptance**
- Existing Legacy Default behavior is unchanged.
- Two Tunnel instances run concurrently and remain isolated.
- Restarting one does not change the other instance's PID, port, logs, Bridge data or credential.
- No duplicate backend or Tunnel process is started by repeated app launch.

**Phase 1 execution log — 2026-11-23**

- [x] Baseline repository and active-process inspection completed without stopping or restarting services.
- [x] Existing automated suite passed before changes: 26/26 tests.
- [x] Added a two-instance creation/isolation test covering distinct IDs, ports, profile paths, log paths, DPAPI credential files, and absence of plaintext test keys in profiles/registry.
- [x] Targeted Multi-Tunnel suite passed: 9/9 tests.
- [x] Full automated suite passed after the test addition: 27/27 tests.
- [x] Static review confirmed the managed Tunnel process stop path checks executable path and the expected per-instance profile in the process command line before task termination. Bridge activity, usage, session files and handover pipe identity are derived from the per-instance environment.
- [x] Live read-only inspection found one active Tunnel Client listening on 127.0.0.1:25836 and its Bridge child process. No second managed Tunnel listener was active in 25837–25936 at inspection time.
- [x] `git diff --check` passed. Existing unrelated/untracked files were preserved.

**Remaining Phase 1 blockers / risks**

- [ ] Real two-Tunnel concurrent start/stop/restart E2E remains unverified. It requires a second valid Tunnel ID and API Key, and must be scheduled so it does not disrupt the active Legacy Default.
- [ ] Automated tests still do not exercise real process ownership, stale PID recovery, restart isolation, Bridge-child orphan handling, or the public legacy API contract.
- [ ] Code review found that the delete path checks the managed Tunnel PID and health listener but does not independently validate the Bridge PID recorded in Bridge status before archiving instance data. Keep deletion unavailable in UI; add Bridge process ownership checks and tests before relying on API deletion for production data.
- [ ] Portable/NSIS installer smoke tests on a clean Windows account or VM remain outstanding.
- [ ] No application runtime code, credentials, profiles, or live service state were changed in this Phase 1 pass.

**Phase 1 gate:** In progress — automated baseline and static isolation checks pass; real concurrency and process-lifecycle safety gates are not yet accepted.

### Phase 2 — Platform foundations

**Deliverables**
- Internal module boundaries and service contracts.
- Versioned API envelope and error conventions while retaining old routes.
- Configuration schema/versioning and migration harness.
- SQLite repository adapter and first additive migration for non-secret metadata.
- Secret-provider interface with Windows DPAPI implementation.
- Structured event/audit envelope and log redaction tests.

**Acceptance**
- Existing JSON/YAML/DPAPI data remains readable.
- Migration can run against copied legacy fixtures and can recover from interruption.
- No plaintext secrets appear in database, browser responses, logs or release output.

### Phase 3 — Personal AI Server

**Deliverables**
- Normalized provider adapter interface.
- Unified model registry and capability metadata.
- Model health/discovery and local endpoint support.
- AI Chat with streaming, cancellation and conversation history.
- OpenAI-compatible gateway for a declared subset, scoped API keys and usage metering.

**Acceptance**
- Provider contract suite covers success, auth failure, rate limit, timeout, malformed response and cancellation.
- Chat streaming and tool-call behavior is consistent across supported providers.
- Gateway compatibility tests pass for every advertised endpoint.
- Local-only mode works without cloud credentials.

### Phase 4 — Personal AI Operating System

**Deliverables**
- Agent definitions and least-privilege tool grants.
- Prompt versioning and test/publish flow.
- Knowledge ingestion pipeline and provenance metadata.
- RAG retrieval with citations and deletion/index invalidation.
- Hybrid Memory with review/edit/forget/export controls.
- Automation scheduler/worker with bounded retries and run history.

**Acceptance**
- Agent runs are bounded, cancellable and auditable.
- Destructive/external actions require configured approval.
- Retrieved content is treated as untrusted input.
- Deleted knowledge is no longer retrievable from indexes or caches.
- Memory provenance and user controls are demonstrable.

### Phase 5 — Personal AI Network

**Deliverables**
- Node identity, enrollment, trust approval and revocation.
- Secure LAN/Tunnel transport adapter.
- Per-node capability registry and health.
- Explicit model/tool sharing and cross-node routing.
- Remote dashboard with role/scoped permissions.

**Acceptance**
- Untrusted nodes cannot enumerate or invoke private resources.
- Revocation takes effect within a documented bound.
- Node loss does not corrupt local data or block local AI use.
- Cross-node actions have identity, scope, audit and approval policy.
- Network security review passes before general availability.

### Phase 6 — Cross-platform and ecosystem maturity

**Deliverables**
- OS adapter implementations and CI for supported platforms.
- Plugin/extension contracts and compatibility policy.
- Public documentation, contributor workflow, signed releases and SBOM.
- Stable/Beta/Development channels and upgrade/rollback tooling.

**Acceptance**
- Platform-specific features degrade gracefully where unsupported.
- Release artifacts are signed and integrity-verifiable.
- Upgrade and rollback preserve user data.
- Governance and security response processes are operational.

---

## 10. Testing and quality strategy

### 10.1 Test layers

| Layer | Required checks |
|---|---|
| Unit | Provider normalization, policy evaluation, validation, migration transforms, routing decisions |
| Contract | Public API schemas, provider adapters, MCP tool schemas, event schemas |
| Integration | Backend + file/SQLite store, DPAPI adapter, Tunnel manager, Bridge/Serena stdio |
| End-to-end | Install, launch, connect, reconnect, multi-instance, chat, tool approval, export/restore |
| Security | Secret redaction, authz boundaries, path traversal, SSRF, prompt injection, untrusted MCP, node revocation |
| Performance | Startup time, idle RAM/CPU, provider latency, retrieval latency, tool-call P50/P95 |
| Compatibility | Legacy data fixtures, previous release upgrades, API aliases, existing Tunnel profiles |
| Packaging | Portable ZIP, NSIS/MSI, clean Windows account, no Node.js preinstalled on target |

### 10.2 Mandatory regression tests

- Loopback binding remains the default.
- Unknown process on port 3211 is never killed or adopted.
- Healthy Tunnel with Bridge-not-ready is not needlessly stopped.
- Auto Reconnect waits for the documented consecutive health failures and honors auth/rate-limit pauses.
- Stopping one Tunnel never stops another.
- DPAPI credentials are never copied as portable secrets.
- Live Log clearing does not delete source logs.
- Context reset is explicit and scoped.
- Tauri close/reopen reuses the intended backend behavior.
- Update never deletes AppData/LocalAppData user data.

### 10.3 Release quality gates

A release candidate must have: passing automated tests, no known critical/high security issue, clean install and upgrade test, backup/restore test, package secret scan, checksum/signature verification, release notes and rollback instructions.

---

## 11. Open-source governance

### 11.1 Repository readiness

Before public release, decide and document:

- License (permissive vs copyleft) and third-party license obligations.
- Code of Conduct and contribution guidelines.
- Security vulnerability reporting channel and private disclosure policy.
- Maintainer roles, review requirements and release authority.
- Versioning policy and deprecation window for public APIs/plugins.
- Support matrix for Windows versions, architectures and runtime versions.
- Privacy policy for any optional cloud integration/telemetry.
- Trademark and branding policy.

No license is assumed by this blueprint. The current root package is marked private; public distribution requires an explicit governance decision.

### 11.2 Suggested contribution workflow

1. Issue/feature proposal with scope and acceptance criteria.
2. Architecture note for cross-module, data, security or API changes.
3. Small pull request with tests and documentation.
4. Required review for security-sensitive changes.
5. CI checks, dependency/license scan and artifact build.
6. Release notes and migration notes for user-visible/data changes.

### 11.3 Release channels

| Channel | Purpose | Compatibility |
|---|---|---|
| Development | Active work, experimental APIs | No stability guarantee; test data only |
| Beta | Early user validation | Migration warnings and backup required |
| Stable | Supported general use | Backward-compatible upgrades and documented deprecation |

Stable must never silently consume an incompatible Development/Beta data schema. Use explicit migration and backup gates.

---

## 12. Feature priority and dependency map

### 12.1 Priority

| Priority | Feature/workstream | Reason |
|---|---|---|
| P0 | Multi-Tunnel isolation verification | Protects existing core functionality |
| P0 | Compatibility and migration harness | Prevents data loss during evolution |
| P0 | Security baseline and secret redaction | Required before API expansion |
| P1 | Provider adapter + model registry | Foundation for all AI experiences |
| P1 | AI Chat and local model support | First user-visible AI platform value |
| P1 | SQLite metadata layer | Reliable state for growing modules |
| P1 | Scoped API gateway | Enables external clients safely |
| P2 | Agent and tool permission model | Depends on model runtime and security policy |
| P2 | Prompt Studio | Independent after prompt schema/API exist |
| P2 | Knowledge Hub + RAG | Depends on ingestion, storage and embedding adapter |
| P2 | Hybrid Memory | Depends on privacy, provenance and deletion model |
| P2 | Automation Studio | Depends on agent runtime, jobs and audit |
| P3 | Node identity and enrollment | Foundation for network |
| P3 | Cross-node model/tool routing | Depends on secure node trust and registry |
| P3 | Remote Dashboard | Depends on authn/authz and secure transport |
| P4 | Cross-platform installers | After OS adapters and CI are mature |

### 12.2 Dependency graph

```mermaid
flowchart TD
  Base[Baseline tests + compatibility] --> Security[Security + secret abstraction]
  Base --> Data[Schema + SQLite migration]
  Security --> Provider[Provider adapter]
  Data --> Registry[Model / provider registry]
  Provider --> Runtime[Unified AI runtime]
  Registry --> Runtime
  Runtime --> Chat[AI Chat]
  Runtime --> Gateway[OpenAI-compatible Gateway]
  Security --> Tools[Tool permission model]
  Runtime --> Agents[Agent Runtime]
  Tools --> Agents
  Data --> Knowledge[Knowledge ingestion]
  Provider --> Embeddings[Embedding adapter]
  Knowledge --> RAG[RAG]
  Embeddings --> RAG
  Data --> Memory[Hybrid Memory]
  Agents --> Automation[Automation]
  Security --> NodeID[Node identity]
  NodeID --> Network[Secure multi-node]
  Runtime --> Network
  Tools --> Network
```

### 12.3 First implementation sequence

The recommended first engineering sequence after this blueprint is:

1. Freeze a baseline and verify current tests/build scripts.
2. Complete real two-Tunnel concurrency verification without changing runtime behavior unless a defect is found.
3. Add compatibility tests and migration fixtures for existing AppData stores.
4. Define provider/model contracts and build the provider adapter layer around existing configuration.
5. Deliver AI Chat as the first end-to-end AI user workflow.
6. Only then begin Agent Studio and Knowledge/RAG, reusing the established runtime, permission and storage contracts.

---

## 13. Key architecture decisions and unresolved questions

| Topic | v1 recommendation | Decision still needed |
|---|---|---|
| Core shape | Modular monolith + isolated Bridge/worker processes | Which modules need separate process isolation after profiling? |
| Frontend | Existing shared HTML/CSS/JS UI for web and Tauri | When to introduce a frontend framework, if ever? |
| Backend | Keep Node.js ESM backend for current Windows product | Cross-platform process and OS adapter strategy |
| Desktop | Tauri 2 shell, stable app identifier | Supported macOS/Linux packaging scope |
| Database | SQLite default; PostgreSQL optional server mode | Select SQLite migration library and schema ownership conventions |
| Vector store | Adapter abstraction; local-first implementation | Choose after RAG workload benchmark |
| Secrets | DPAPI now, cross-platform OS secret adapter later | Rotation/recovery UX and recovery-key policy |
| AI provider API | OpenAI-compatible common subset plus native adapters | Exact compatibility subset and provider support matrix |
| Model routing | User policy first; capability-based routing later | Cost/latency scoring and failover semantics |
| Memory | Explicit, scoped, inspectable and deletable | Which memory types are opt-in by default? |
| Network | Tunnel/LAN transport with application-level node identity | Enrollment, key rotation and remote role model |
| License | No assumption | Choose after dependency and distribution review |
| Telemetry | Off by default; local audit only | Whether to offer opt-in anonymous diagnostics |

These decisions should be resolved in focused architecture decision records (ADRs), not silently embedded in code.

---

## 14. Migration and backward-compatibility policy

1. Keep the project root path stable while existing Tunnel profiles, scheduled tasks and Serena configuration refer to it. Relocation is a coordinated migration.
2. Preserve current AppData and LocalAppData locations until an explicit migration is tested.
3. Preserve Legacy Default as the canonical first Tunnel instance and keep existing single-Tunnel API routes as compatibility aliases.
4. Never overwrite a credential/profile/log during migration without backup and validation.
5. Read old formats during a transition window; write only the new format after successful validation.
6. Migrations must be idempotent where possible, interruption-safe and observable.
7. Do not bundle per-user secrets or runtime state in portable ZIP, installer resources or source control.
8. Keep current backend/Bridge process ownership and stdio transport intact until a replacement has passed parity and failure-mode tests.
9. Keep existing UI IDs, event handlers and route contracts unless a tested compatibility adapter replaces them.
10. Any breaking change requires a migration guide, backup instructions and rollback plan.

---

## 15. Definition of done for TD Master Blueprint v1.0

- [x] Product vision and core principles documented.
- [x] Three product pillars and functional modules documented.
- [x] Existing implementation separated from planned capabilities.
- [x] Current and target architecture documented.
- [x] Data/database strategy documented.
- [x] Security and network exposure gates documented.
- [x] UI/UX navigation documented.
- [x] Phased roadmap and acceptance gates documented.
- [x] Testing and release strategy documented.
- [x] Open-source governance decisions identified.
- [x] Feature priority and dependency map documented.
- [x] Backward-compatibility and migration policy documented.

**Blueprint status:** Ready for product/architecture review. It is a planning baseline, not an implementation completion claim. Revisit this document when a phase is accepted or a material architecture decision changes.
