# TD Privileged Execution — Architecture Specification

Status: Phases 1–3 implementation complete; installer/runtime verification remains in Phase 4.
Scope: Windows-only privileged operations initiated by the Remote MCP Bridge.

## 1. Goals

- Allow selected TD tools to perform narrowly defined Windows operations that require elevation.
- Keep the Dashboard, Node.js backend and normal MCP Bridge running as the signed-in user.
- Keep the existing Safety Gate as the sole approval enforcement point.
- Avoid repeated UAC prompts during a bounded helper session, without turning that session into blanket consent.
- Preserve existing MCP tool names and behavior unless a separately reviewed migration is approved.

## 2. Non-goals

- Do not run the entire Dashboard, backend or Bridge as Administrator.
- Do not convert existing user-level tools (including arbitrary PowerShell execution) into elevated tools.
- Do not expose an unrestricted elevated shell, command string, script path, or arbitrary executable launcher.
- Do not replace, bypass, weaken or auto-satisfy Approval Token / Trusted Harness checks.
- Do not introduce a permanent Windows service or scheduled task in the first implementation.

## 3. Trust boundaries

The normal Bridge remains unelevated. A dedicated, short-lived Privileged Helper is the only elevated process.

The Helper accepts a fixed set of structured operations. It must not accept arbitrary PowerShell, cmd.exe, executable paths, script bodies, or unrestricted registry paths. Each operation validates its arguments, allowed target scope and expected state before acting.

The Helper is started through Windows UAC (runas). A bounded helper session may serve multiple permitted operations after one successful elevation. The session is transport authorization only; it is not user consent for any individual action.

## 4. Two independent checks

Every privileged call must pass both checks:

1. **Privilege availability:** a live Helper pipe session exists, the pipe ACL is restricted to the current Windows user, the connected client PID matches the Bridge PID supplied at helper launch, and the requested operation is in the helper allowlist.
2. **Action authorization:** the existing Safety Gate classifies the actual action and parameters. HIGH and CRITICAL actions still require the existing user-confirmed, action/parameter/target/context-bound, single-use approval token (or the explicitly enabled and valid Trusted Harness evidence path).

Administrator membership, an elevated token, or an active Helper session must never lower risk, create an approval token, mark a token approved, extend token expiry, or skip consumption.

The existing two-minute approval-token TTL and one-time consumption semantics remain unchanged. Do not add blanket session-based approval in this project phase.

## 5. Tool metadata and discovery

Add an explicit privilege field to Registry metadata with values user or administrator.

- user is the default for every existing tool.
- administrator is assigned only to newly introduced, narrowly scoped privileged tools.
- Missing or invalid privilege metadata fails closed to user for execution and is surfaced as unknown/unclassified for diagnostics; it must never grant elevation.
- Registry metadata is descriptive. The Helper independently enforces its operation allowlist and never trusts MCP metadata supplied by a caller.
- Existing capability/group/risk metadata and direct MCP invocation remain compatible.

## 6. Helper session transport

Preferred first implementation: an on-demand elevated helper process, not a persistent service.

- Start through UAC once when a privileged operation first requires it.
- Use a randomly named, per-session IPC endpoint with an OS-enforced ACL restricted to the current Windows user.
- Use the Windows named-pipe ACL granting read/write only to the original Bridge user's SID (plus SYSTEM and Administrators) and verify the connected client PID against the Bridge PID supplied at launch; reject unexpected client PIDs, malformed messages and replayed request IDs.
- Use bounded message sizes, strict JSON deserialization, operation-specific allowlists and explicit connection/request/idle timeouts.
- Use a random per-session pipe name and unique request IDs; never accept caller-supplied privilege claims.
- The PID binding is defense against unintended local clients, not a cryptographic boundary against a hostile process running as the same Windows user. Keep the operation surface read-only until stronger same-user process provenance is implemented and reviewed.
- Close the IPC endpoint and terminate the helper on Bridge shutdown, explicit close, idle timeout, parent-process exit or protocol violation.
- UAC cancellation, helper startup failure, timeout, disconnect and non-zero operation results return explicit errors. Never fall back to running the operation unelevated if that would change its meaning.

The helper binary/script must be staged from a trusted, installer-owned application directory with restrictive write ACLs. The user-writable project checkout and AppData must not be trusted as the source of elevated code.

## 7. Audit

The Bridge records redacted request/result audit events with tool, operation, allowlisted service name, success/failure and a bounded error string. Approval events continue to be recorded by the existing Safety Gate. A separate Windows-side event stream for helper process start/stop and rejected pipe clients is deferred to Phase 4; never log approval tokens, raw security descriptors or session secrets.

Approval events continue to be recorded by the existing Safety Gate. Helper audit records must correlate with the Bridge request ID without copying approval secrets.

## 8. Initial operation scope

Start with a minimal allowlist selected after the first implementation review. Candidate read-only diagnostics may include querying Windows service state or selected system configuration. Mutations such as service start/stop, firewall changes, Registry writes, driver/software installation and protected-file changes are excluded until each operation has an explicit schema, risk classification, target constraints, tests and user-facing description.

No generic elevated PowerShell tool is in scope.

## 9. Compatibility and packaging

- Existing user-level tools and MCP schemas remain unchanged.
- The helper is packaged as a first-class installer resource and resolved from the installed application resource directory, not from the current working directory.
- Development mode may use a repository build output only when its path and integrity are explicitly verified.
- Portable and installed builds must both fail closed if the helper is missing or its integrity check fails.
- User data, credentials and existing AppData state are not migrated or modified.

## 10. Implementation phases and acceptance

### Phase 1 — Architecture audit (complete)
- Confirm Bridge composition, Registry metadata, Safety Gate approval path, Windows/desktop packaging boundaries and current repository state.
- Preserve existing uncommitted work.

### Phase 2 — Helper protocol and isolated prototype (complete)
- Added a self-contained .NET Windows helper under remote-mcp-bridge/privileged-helper.
- The helper exposes only get_service_security_descriptor for a fixed allowlist: WinDefend, MpsSvc, EventLog, Schedule and WdNisSvc. There is no shell, arbitrary process, script or mutation operation.
- The elevated helper hosts a random per-session Windows named pipe using an explicit PipeSecurity ACL for the original Bridge user's SID, verifies the connected client PID against the Bridge PID supplied at launch, limits request size, rejects duplicate request IDs, and exits after five minutes idle or when the client disconnects.
- Added a Node client that verifies the helper SHA-256 before launch, starts it through UAC, reuses the pipe session, applies request/connect timeouts, rejects unsupported targets, and fails closed on missing/mismatched helper configuration. Environment-based helper path/hash overrides are accepted only with an explicit development-mode flag; production remains disabled until Phase 4 resolves the installer-owned resource and pinned hash.
- Bridge shutdown closes the helper session.
- Built the self-contained win-x64 helper successfully. The published executable is a local build artifact and is not committed or packaged yet.
- UAC acceptance/cancellation and elevated access have not been exercised interactively; these remain Phase 4 runtime checks.

### Phase 3 — Safety Gate and Registry integration (complete)
- Registry metadata now carries privilege=user|administrator. All existing tools default to user; only admin_service_security_descriptor is marked administrator. Invalid/missing privilege values never grant elevation.
- MCP tools/list and the Bridge tool catalog publish the privilege field.
- Registered admin_service_security_descriptor through the existing wrapped registration path. Its handler reaches the helper only after the universal Safety Gate wrapper has classified and permitted the action.
- Classified the initial read-only diagnostic as MEDIUM. Future HIGH/CRITICAL elevated mutations must still use the unchanged action/parameter/target/context-bound, single-use Approval Token or valid Trusted Harness path.
- Administrator privilege metadata and a live helper session do not create approval evidence, lower risk, or skip Safety Gate checks.
- Added tests for default-user metadata, explicit administrator metadata, helper target allowlisting, integrity fail-closed behavior, and MCP registration/catalog behavior.

### Phase 4 — Installer and runtime verification
- Package helper from the canonical build source.
- Verify UAC cancellation, one UAC prompt per helper session, per-action approval, ACLs, process cleanup, development build and installed build.
- Run focused tests and the full Bridge suite.

Acceptance requires that an elevated operation cannot run without both a valid Helper session and any required action approval; arbitrary commands cannot be executed by the Helper; existing user-level tools retain their current behavior.

## 11. Audit findings and constraints

- remote-mcp-bridge/index.mjs owns tool registration, wrapped handler execution, the Safety Gate wrapper, registry construction and startup verification.
- remote-mcp-bridge/safety-gate.mjs owns risk classification, approval issuance/consumption, Trusted Harness evidence and audit logging.
- remote-mcp-bridge/tool-registry.mjs now carries group/source/capability plus explicit user/administrator privilege metadata; existing registrations default to user.
- Current HIGH/CRITICAL approval tokens are single-use and expire after two minutes. Approval remains independent from Windows process integrity/elevation.
- Existing PowerShell tools explicitly run as the signed-in user. There is no existing Admin helper/elevation subsystem in the Bridge or Tauri source.
- The desktop app reuses the shared backend and packages Bridge resources; helper packaging must follow the existing installer/resource pipeline.
- The working tree already contains unrelated user changes in remote-mcp-bridge/index.mjs, remote-mcp-bridge/safety-gate.mjs, and remote-mcp-bridge/smoke-test.mjs, plus numerous untracked skill files and docs/tool-architecture-phase1.md. These must be preserved and reviewed before touching overlapping files.
- Memory CLI detail reads were not completed because the command requires --file <name> arguments; the core memory map and conventions were read directly.
