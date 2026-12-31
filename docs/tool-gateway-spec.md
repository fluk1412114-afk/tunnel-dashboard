# Phase 8 - Unified Tool Gateway Specification

Status: approved for Phase A (Registry and Metadata) and Phase B (Grouping Hints). Phase C and external Gateway routing remain unapproved.

## 1. Architecture

### 1.1 Role of the Gateway

The Gateway is an in-process routing, grouping and annotation layer. It is not a separately registered MCP tool and does not add a new public call endpoint in Phases A or B.

- Existing MCP tool names and handlers stay unchanged. The Registry and metadata are additive.
- MCP clients continue calling existing tools directly by name. Phase A/B do not introduce a gateway-call tool or a second invocation protocol.
- The in-process routing contract is reserved for trusted Bridge-internal callers and must invoke the wrapped handler from `toolDefinitions`; exposing it to an external client requires a separately reviewed phase.
- The Gateway does not contain tool logic and does not replace the Safety Gate.

### 1.2 Boundary between Gateway and Safety Gate

This boundary is the most important rule of this spec.

- The Safety Gate lives in `remote-mcp-bridge/safety-gate.mjs` and the wrapper in `remote-mcp-bridge/index.mjs`. It is the single enforcement point.
- The Gateway must not be a channel that bypasses the Safety Gate.
- Every tool call, whether routed through the Gateway or called directly, goes through the existing `server.registerTool` wrapper. That wrapper runs `classifyRisk`, `requiresApproval`, the Trusted Harness path and the Approval Token path.
- The Gateway must never call raw handlers. Any future in-process route operation must invoke the same wrapped entry point used by direct callers; no external route endpoint is part of Phase A/B.
- HIGH and CRITICAL risk levels require approval through the existing Approval flow. The Gateway must not auto-approve anything.
- The Gateway must not lower a risk level based on Registry Metadata. Risk comes only from `classifyRisk(action, params)` plus the existing escalation rules (destructive command text, overwrite, sequence worst-step).
- The Trusted Harness (`TUNNEL_DASHBOARD_TRUSTED_HARNESS`) and Approval Token (`__approvalToken`, `__harnessApprovalId`) mechanisms stay intact. The Gateway passes these gate-only keys through unchanged.
- If the Gateway cannot route a call safely, it returns an error. It never falls back to direct handler execution.

### 1.3 What the Gateway may and may not do

May do:
- Build a Registry from actual Bridge registrations.
- Publish group, capability and source metadata through the standard MCP Tool _meta field.
- Reserve an in-process route contract that, if implemented in a future phase, invokes only Safety-Gate-wrapped handlers.
- Apply grouping hints to tool discovery.

May not do:
- Execute handlers directly.
- Skip or weaken the Safety Gate.
- Change risk levels or approval requirements.
- Hide tools from direct callers.
- Store or cache approval tokens.

### 1.4 Gateway Routing Mechanism

Phase A/B establish the Registry and discovery metadata; they do not expose a new MCP routing endpoint.

- The canonical routing table remains the `toolDefinitions` array populated by the wrapped `server.registerTool` in `index.mjs`.
- Any future in-process route operation must resolve a tool by exact name and invoke only its wrapped handler from `toolDefinitions`, never the raw handler.
- It must forward `args`, `extra` and `onOutput` unchanged so the existing Safety Gate, MCP session binding, streaming and telemetry behavior remain identical.
- No Gateway route operation is registered as an MCP tool in Phase A/B. External Gateway invocation and recursive-call controls require a separate implementation phase and tests before exposure.
- Direct MCP calls remain the only public invocation path during Phases A/B and continue through the same Safety Gate wrapper.

## 2. Tool Registry and Capability Mapping

### 2.1 Source of truth

The Registry is generated from Bridge runtime registration. The source of truth is the `toolDefinitions` array populated by the wrapped `server.registerTool` in `remote-mcp-bridge/index.mjs`. No manual list is maintained.

### 2.1.1 Source module metadata mechanism

The installed `@modelcontextprotocol/server` SDK is version 2.4.0. Its `McpServer.registerTool(name, config, callback)` contract accepts three arguments; the config supports the standard MCP Tool `_meta: Record<string, unknown>` field. The Bridge must not invent a fourth SDK argument.

Metadata is supplied explicitly at module registration boundaries:

- `tool-registry.mjs` exports `withToolMetadata(server, { group, sourceModule, capabilities })`. Each registration module receives this metadata-aware server adapter; individual handlers and their schemas are not changed.
- The adapter adds the namespaced MCP extension `_meta["com.td.tool"] = { group, sourceModule, capability }` to the existing tool config, preserving any unrelated `_meta` keys.
- `index.mjs` remains the single Safety Gate wrapper and reads the metadata from the registered config. It stores the validated value in a sidecar `toolMetadata` Map keyed by exact tool name.
- Capability is explicit per-tool registration metadata supplied by each module capability map. A missing capability is `unknown`; it is never inferred from tool names, descriptions, risk or annotations.
- The SDK receives the ordinary three-argument `registerTool(name, config, wrappedHandler)` call. No monkey-patching of SDK internals or custom top-level Tool fields is permitted.
- If metadata is missing or incomplete, the tool is assigned `Unclassified`, `unknown`, `unknown`, and a startup warning is logged. It remains callable.
- The `com.td.tool` metadata is descriptive discovery metadata only. It never grants permission or changes Safety Gate behavior.

### 2.2 The six groups and runtime inventory

The Registry has six core functional groups. "Upstream" is a separate source category for proxied external tools, not a seventh core group. "Unclassified" is a fallback state, not a functional group. Group assignment comes from `toolMetadata`, not name guessing. The inventory below is the baseline observed from current Bridge registration source; startup verification must use actual runtime registrations, including conditional and proxied registrations.

Group 1 — Computer Control (`computer-tools.mjs`): 33 tools
computer_accessibility_tree, computer_blood_status, computer_click, computer_context, computer_control_status, computer_drag, computer_emergency_stop, computer_feedback_status, computer_focus, computer_focus_verify, computer_get_windows, computer_keypress, computer_latest_frame, computer_monitor, computer_move, computer_observe, computer_restore_window, computer_return_control, computer_screen_info, computer_screenshot, computer_scroll, computer_sequence, computer_start, computer_status, computer_stop, computer_stream_start, computer_stream_status, computer_stream_stop, computer_take_control, computer_type, computer_wait_change, computer_watch, computer_window_info

Group 1 (cont.) — Computer Control (`index.mjs`, legacy instance only): 5 tools
desktop_click, desktop_keypress, desktop_screenshot, desktop_scroll, desktop_type_text

Group 2 — Development (`code-tools.mjs`, `lsp-tools.mjs`): 13 tools
edit_block, replace_content, replace_in_files, search_for_pattern, find_file, lsp_status, lsp_start, lsp_stop, lsp_document_symbols, lsp_references, lsp_rename, lsp_diagnostics, lsp_hover

Group 3 — System Operations (`index.mjs`, `background-jobs.mjs`): 11 tools
system_info, list_directory, read_file, write_file, create_directory, run_powershell, run_powershell_batch, run_powershell_start, run_powershell_status, run_powershell_output, run_powershell_cancel

Group 4 — Memory & Skills (`memory-tools.mjs`, `skills.mjs`): 14 tools
handoff_complete, handoff_read, handoff_write, memory_create, memory_index, memory_read, memory_search, memory_update, project_architecture, project_overview, skills_get, skills_list, skills_reload, skills_search

Group 5 - Task Runtime (tasks.mjs, index.mjs): 10 tools
request_user_input, task_cancel, task_create, task_get, task_list, task_plan_create, task_safety_stop_all, task_step_update, task_update, work_trace

Group 6 — Unified Security Gate (`safety-gate.mjs`): 6 tools
safety_classify, safety_consume_approval, safety_harness_status, safety_list_harnesses, safety_pending_approvals, safety_request_approval

Upstream (`upstreams.mjs`): 1 tool plus proxied tools
upstream_status, plus all `serena__*` proxied tools (group "Upstream", marked proxied).

Unclassified fallback: no baseline tools. Any future registration without complete explicit metadata is assigned to group "Unclassified", capability "unknown", and sourceModule "unknown" with a startup warning.

Notes:
- Tools referenced in activity logging but not registered (move_file, create_text_file, handoff, project) are not Bridge tools. They must not appear in the Registry.
- `desktop_*` tools are registered only when `IS_LEGACY_INSTANCE` is true. The Registry reflects the actual registration at startup.

### 2.3 Registry entry fields

Each Registry entry contains:
- name: tool name (string).
- group: one of the six groups, "Upstream", or "Unclassified".
- capability: one of read, write, run, delete, network, desktop, or unknown. "unknown" is the required fallback when metadata is missing or incomplete; it is descriptive metadata and never grants or changes permission.
- riskLevel: from `classifyRisk` at registration time (base level only; actual level depends on params at call time).
- deprecated: boolean (true for desktop_*).
- upstream: boolean (true for proxied tools).
- sourceModule: the module that registered the tool.

### 2.4 Duplicate name detection

Two layers, different stages:

- Registration layer (hard error): if a name already exists in `toolDefinitions` when `server.registerTool` is called, the Bridge throws an error and the Bridge does not start. This is a fatal configuration error.
- Startup layer (defensive check): Registry verification detects duplicate names if registration state is corrupted or bypasses the wrapper. It logs an error and disables grouping metadata publication for that startup. Direct tools remain registered and callable; no duplicate is silently selected.
- Duplicate detection is by exact name match, case-sensitive.

### 2.5 Ungroupable tools

- If a tool cannot be assigned to one of the six groups or "Upstream", it is placed in group "Unclassified".
- An "Unclassified" entry is logged as a warning at startup.
- Unclassified tools remain directly callable. Grouping is metadata, not a permission gate.

### 2.6 Registry verification

- At startup, the Bridge builds the Registry from the actual `toolDefinitions` and `toolMetadata` Map after all conditional and upstream registrations have completed.
- The check verifies: count matches, no missing names, no extra names, and no duplicate names.
- A mismatch logs an error and disables grouping metadata publication for the affected startup. Direct MCP calls still work.
- Every registered MCP Tool receives the validated `com.td.tool` entry in its standard `_meta` field. The Registry and the metadata advertised through `tools/list` must agree.
- A test asserts Registry count equals registered tool count and that each advertised metadata entry maps to the same Registry record.

## 3. Permission and Approval Flow

### 3.1 Enforcement on every path

- The Safety Gate wrapper in `index.mjs` wraps every `server.registerTool` call. There is no unwrapped registration path for Bridge tools.
- The Gateway does not register its own tools. It reuses the existing wrapped registration.
- Direct calls by name go through the same wrapper; they bypass Gateway routing, not the Safety Gate.
- If a future in-process Gateway route is introduced, it must go through the same wrapper by invoking the wrapped handler selected by exact name. Phase A/B expose no such call path.
- If the future route contract invokes the same wrapped handler, approval enforcement will be identical to the direct-call path.

### 3.2 Risk classification rules (unchanged)

- `classifyRisk(action, params)` returns LOW, MEDIUM, HIGH or CRITICAL.
- Unknown actions default to MEDIUM (no approval required, but logged).
- Destructive command text escalates to CRITICAL.
- `write_file` with `overwrite: true` escalates to at least HIGH.
- `computer_sequence` inherits the worst risk of its inner steps.
- `_riskOverride` in params can only escalate, never downgrade below the base level (enforced by `safety_request_approval` check; the Gateway must not pass `_riskOverride` through without the existing validation).

### 3.3 Approval requirements

- LOW and MEDIUM: no approval. Proceed.
- HIGH and CRITICAL: require an approved token or Trusted Harness evidence.
- The Gateway must not change these thresholds.
- The Gateway must not accept a risk level from Registry Metadata. It must call `classifyRisk` at call time (done by the wrapper).

### 3.4 Trusted Harness and Approval Token

- Trusted Harness is controlled by `TUNNEL_DASHBOARD_TRUSTED_HARNESS`. The Gateway does not change this.
- `__harnessApprovalId` binds to the MCP session id from transport context. The Gateway passes it through.
- `__approvalToken` is single-use and expires after 2 minutes. The Gateway does not cache or reuse tokens.
- The Gateway passes `__approvalTarget` and `__approvalContext` through unchanged.

### 3.5 No risk lowering from metadata

- The Registry stores a base risk level for display only.
- At call time, `classifyRisk` recomputes the level from the action name and params.
- The Gateway must not use the Registry risk level to skip or shortcut approval.

## 4. Timeout and Background Job Handling

### 4.1 Two execution modes

- Short mode: `run_powershell` and `run_powershell_batch`. Maximum 120 seconds. Blocks the caller until done.
- Background mode: `run_powershell_start` plus `run_powershell_status`, `run_powershell_output`, `run_powershell_cancel`. Returns a Job ID immediately. Does not block.

### 4.2 Selection rule (single, unambiguous)

The caller chooses the mode. The Gateway does not auto-promote.

- If the caller expects the command to finish within 120 seconds, use short mode.
- If the caller expects the command to take longer than 120 seconds, use background mode.
- If the caller is unsure about the duration, use background mode (explicit choice by the caller).
- If no Duration Hint is provided at all, the Gateway uses short mode. The Gateway must not switch to background mode on its own.
- "Unsure about duration" (explicit caller choice) and "no Duration Hint" (default) are different conditions. The former leads to background mode; the latter leads to short mode.
- A short-mode call that exceeds 120 seconds is terminated by the existing timeout. The caller must restart it in background mode if needed.

### 4.3 Background job lifecycle

- `run_powershell_start` returns a Job ID (UUID) immediately.
- The job is stored under `DATA_ROOT/jobs` as JSON plus stdout/stderr log files.
- Status values: queued, running, completed, failed, cancelled, timeout.
- Output is capped at 5 MB per stream. Truncation is flagged in the job record.
- Offset-based reads support continuous polling.
- Cancel terminates the process tree via `stopSpawnedProcessTree`.

### 4.4 Job tracking and instance isolation

- Each job record stores `instanceId`. A job belongs to the Bridge instance that created it.
- Cross-instance access is denied. `status`, `readOutput` and `cancel` reject jobs whose `instanceId` does not match the current instance.
- The Gateway passes `instanceId` through. It does not override it.

### 4.5 Recovery on Bridge restart

- On startup, `recoverOnStartup` marks all running and queued jobs as failed with error "bridge restarted: process no longer tracked".
- Orphaned processes are killed if the PID and spawnedAt match.
- Job files remain on disk for audit. They are cleaned up by TTL (7 days for terminal jobs).

### 4.6 Cancel rules

- Cancel on a terminal job returns `alreadyTerminal: true`. No error.
- Cancel on a running job sets status to cancelled, kills the process tree, and persists the change.
- The Gateway does not auto-cancel jobs. Cancel is always an explicit call.

### 4.7 Concurrency and guard

- `evaluatePowerShellGuard` prevents duplicate identical commands and limits concurrent PowerShell processes to 8.
- The Gateway does not bypass this guard.

## 5. Error Handling and Recovery

### 5.1 Error contract

All tool results follow the MCP content shape:

- Success: `{ content: [{ type: 'text', text: <JSON or string> }] }`.
- Error: `{ isError: true, content: [{ type: 'text', text: <message> }] }`.

The Gateway preserves this shape. It does not wrap or reformat handler results beyond adding optional metadata fields.

### 5.2 Error types and handling

| Error type | Source | Gateway behavior |
|------------|--------|------------------|
| Handler error | Tool handler throws or returns isError | Pass through as-is. Log to activity file. |
| Timeout | Short-mode command exceeds 120s | Terminated by existing timeout. Caller must use background mode. |
| Process crash | child process exits non-zero | Job status set to failed with exit code and stderr. |
| Job state corruption | JSON parse failure on job file | Skip corrupt file in listJobs. Job appears as not found. |
| Gateway failure | Registry mismatch or routing error | Log error. Disable grouping hints. Direct calls still work. |
| Audit log failure | Disk write failure | Silently swallowed. Never blocks execution. |

### 5.3 Recovery procedures

- Job state corruption: corrupt files are skipped. A new job can be started. No automatic repair.
- Bridge restart: running/queued jobs marked failed. See section 4.5.
- Gateway failure: grouping hints disabled, direct calls remain available. The Bridge continues to serve tools.
- Audit log failure: execution continues. The failure is not surfaced to the caller.

### 5.4 Error metadata (additive)

The Gateway may add these fields to error results (additive, not required by callers). Because an MCP result is `{ content: [{ type: 'text', text }] }`, the metadata is added as extra keys inside the JSON object carried in the `text` field. For non-JSON text results, the metadata is omitted.

- `gatewayError`: boolean, true if the error originated in the Gateway layer.
- `group`: the tool's group.
- `riskLevel`: the computed risk level (if available).

## 6. Backward Compatibility

- All existing tool names and schemas remain valid. No rename, no removal.
- desktop_* tools are kept (deprecated) until caller audit shows zero usage. They are marked deprecated in their descriptions.
- No removal without a separate approved migration.
- The Gateway is additive. It does not change the behavior of any existing tool.
- Clients that do not use the Gateway see no change.

## 7. Migration and Rollback

### 7.1 Phases

- Phase A: Add the Registry, metadata-aware registration adapters, explicit per-module metadata and startup verification. No tool behavior or names change. Pass criteria: actual Registry count equals registered tool count; all registered tools have valid metadata or the explicit Unclassified fallback; existing tests pass.
- Phase B: Publish validated group/capability/source metadata through the MCP-standard Tool `_meta["com.td.tool"]` field in `tools/list`. No custom top-level Tool fields, new MCP tools, or call-routing endpoint are added. Pass criteria: clients receive metadata through `_meta`; direct calls still work; all existing tests pass.
- Phase C: Remove deprecated tools only after caller audit confirms zero usage. Pass criteria: full test suite passes before and after removal; separate approval required.

### 7.2 Phase pass criteria

Each phase must satisfy all of these before moving to the next:
1. All existing tests pass (safety-gate 46, spawn-guard 3, background-jobs 4, bridge tests).
2. Syntax checks pass for changed files.
3. No new approval bypass introduced.
4. Risk levels unchanged or stricter.
5. Direct calls still work.

### 7.3 Rollback

- Rollback for Phase A: revert metadata additions. Handlers untouched.
- Rollback for Phase B: revert grouping hints. Registry remains.
- Rollback for Phase C: restore removed tools from git. Full test suite before and after.
- Rollback is always possible because handlers are never modified by the Gateway.

### 7.4 No tool removal during migration

- No tool is removed or changed during Phases A and B.
- Removal in Phase C requires a separate approved migration and full test suite pass.

## 8. Test Plan

### 8.1 Unit tests

- Registry generation matches registered tools count.
- Registry entries have all required fields (name, group, capability, riskLevel, deprecated, upstream, sourceModule).
- Duplicate name detection works.
- Ungroupable tools land in "Unclassified".
- Group assignment matches source module.

### 8.2 Integration tests

- MCP tools/list exposes group, capability and source metadata through the standard Tool _meta extension (com.td.tool).
- Direct calls still pass through the Safety Gate when Gateway routing is bypassed.
- Any future in-process Gateway routing phase must test mocked wrapped handlers and equivalent MCP result shapes; this is not part of Phase A/B.
- Any future routed-call path must test approval with synthetic HIGH-risk handlers and test-only approval fixtures; Phase A/B tests direct-call enforcement only.
- Background job start/status/output/cancel are tested with a mocked job manager and temporary test storage; no real PowerShell process is started.
- Cross-instance access is tested with synthetic instance identifiers and mocked job records.

### 8.3 Compatibility tests (before/after behavior comparison)

These tests must not alter user data, external systems, running processes, desktop state, or persistent application state. They compare contracts using fixtures and mocks, not live production handlers.

- For read-only tools: use mocked handlers and safe synthetic fixtures to compare direct-wrapper and Gateway-routed results (same isError and MCP content shape). Do not read arbitrary user files, credentials, or live system state as part of the compatibility suite.
- For write/run/delete and desktop-control tools: compare input schema, declared annotations, risk classification and approval requirement only. Do not execute these tools.
- Assert risk level is the same or stricter.
- Assert approval requirement is the same or stricter.
- Any separate live smoke test must be explicitly scoped to an individually reviewed, non-destructive operation and must not be treated as part of the compatibility suite.

### 8.4 Regression tests

- safety-gate: 46/46 pass.
- spawn-guard: 3/3 pass.
- background-jobs: 4/4 pass.
- bridge tests: all pass.
- TD main tests: 184/184 pass.

### 8.5 Security tests

- No new approval bypass: direct calls to HIGH-risk tools without a token return approval_required. Any future Gateway route must pass the same synthetic test.
- Risk levels unchanged or stricter: compare classifyRisk output before and after.
- Trusted Harness and Approval Token behavior remains unchanged for direct calls. Future Gateway routing must prove both paths before exposure.
- Direct calls still enforce approval (bypass Gateway test).

## Open questions

Resolved:

- Grouping is exposed through the MCP-standard Tool _meta extension (com.td.tool). It is not a custom top-level field, separate tool or filter. Resolved: exposed through _meta.
- Deprecated tools are marked, not hidden. Hiding would break backward compatibility. Resolved: marked only.

## Approval status

This spec is approved for implementation of Phase A (Registry and Metadata) and Phase B (Grouping Hints) only. Phase C and any external Gateway routing endpoint are not approved and require separate approval.