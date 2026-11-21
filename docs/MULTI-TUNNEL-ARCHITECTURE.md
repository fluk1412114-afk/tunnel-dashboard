# Multi-Tunnel Architecture & Delivery Plan

## Status

**Design only — Multi-Tunnel is not implemented yet.** The current runtime is Single Tunnel. Do not add a second Tunnel ID to the existing profile expecting parallel connections; saving the ID replaces the active profile value.

## Verified current constraints

- `server.mjs` uses one fixed Tunnel Client profile under `%APPDATA%\tunnel-client\remote-mcp.yaml`.
- The health listener is fixed at `127.0.0.1:25836`.
- One PID file, Tunnel log, Bridge status file, startup state and reconnect state are shared.
- `startTunnel`, `stopTunnel`, `status`, Auto Reconnect and watchdog logic are global single-instance operations.
- The Bridge command is launched by Tunnel Client as an MCP stdio child process. Bridge activity, usage, session context and readiness files currently use shared paths.
- The API Key is currently stored as one machine-protected credential, not selected per Tunnel.
- The UI exposes one Tunnel ID field and one set of Start/Stop/Restart controls.

## Target design

Keep the existing Single Tunnel profile as the **default legacy instance**. Add a registry of named instances and make all runtime state instance-scoped.

Each Tunnel instance needs:

- Stable internal ID (generated UUID), display name and enabled flag.
- Validated Tunnel ID; never use the external Tunnel ID as a filesystem path.
- A credential reference to a separately DPAPI-protected secret. Never return the secret to UI or logs.
- Dedicated profile file, local health/admin port, PID file, Tunnel log and Bridge status/startup files.
- Dedicated reconnect preference, retry timer, health state and operation lock.
- Dedicated Bridge environment/instance identity so activity, usage, context and Bridge readiness cannot overwrite another instance's data.

Suggested storage layout:

```text
%APPDATA%\TunnelDashboard\tunnels\<instance-uuid>\
  config.json          # metadata only; no plaintext API Key
  profile.yaml
  tunnel-client.pid
  tunnel-client.log
  bridge-status.json
  startup-state.json
  auto-reconnect.json
  activity.jsonl
  usage.jsonl
  session-usage.json
%LOCALAPPDATA%\TunnelDashboard\tunnels\<instance-uuid>\credential.dpapi
```

Suggested port allocation: reserve `25836` for the existing legacy instance, then allocate from a documented private range (for example `25837–25936`) after checking both the registry and actual listeners. Never assume a port is free based only on the registry.

## Isolation and safety invariants

1. Start/Stop/Restart/Auto Reconnect operate on exactly one instance ID.
2. No global `busy` flag may serialize unrelated instances; use per-instance operation locks plus a small registry lock for create/delete/update.
3. A failed Tunnel must not stop, restart, or clear state belonging to another Tunnel.
4. Verify PID ownership by executable path and expected command/profile before terminating a process.
5. Never delete an instance directory while its process or Bridge is running. Require explicit stop and confirmation before deleting metadata/secrets; preserve logs/backups unless user explicitly requests deletion.
6. Allocate unique local ports and pass the correct profile/instance environment to each Tunnel Client.
7. Bridge process environment must namespace all mutable paths (activity, usage, context, status) by instance. Keep Serena project selection explicit; do not silently share mutable session state.
8. API Key encryption remains DPAPI machine-bound. Credential rotation for one instance must not change another instance's key.
9. UI must display the selected instance clearly before destructive actions and show independent state per instance.
10. Preserve the current API routes as compatibility aliases to the legacy default instance during migration.

## Delivery phases

### Phase 1 — Multi-Tunnel Core

- Introduce an instance registry and safe migration that imports the existing profile as the legacy default without changing its Tunnel ID, credentials, ports or running PID.
- Refactor process lifecycle, readiness, reconnect, logging and credential lookup to accept an instance ID.
- Namespace Bridge status/activity/usage/context paths per instance.
- Add assert-based tests for ID validation, path isolation, port collision, legacy migration, PID ownership and independent failure handling.
- Do not auto-start additional instances during migration.

### Phase 2 — Multi-Tunnel UI

- Add/list/select/rename/update/delete instance actions.
- Show each instance's Tunnel, Bridge, Serena and reconnect state.
- Provide per-instance Start/Stop/Restart and log filtering.
- Require confirmation for deleting an instance; refuse deletion while running.
- Keep the existing dashboard layout and legacy instance visible as the first/default card.

### Phase 3 — User Documentation

- Publish Thai installation guide and user manual.
- Explain prerequisites and the exact install order for Portable and Source builds.
- Add per-Tunnel setup, credential handling, lifecycle, troubleshooting and safe removal steps.
- Include screenshots only after the UI is implemented and verified; do not use mock screenshots as proof of shipped functionality.

## Acceptance criteria

- Existing Single Tunnel starts and reconnects as before after migration.
- Two configured Tunnel instances can run concurrently on distinct ports and distinct profiles.
- Stopping/restarting one instance does not change the other's PID, port, logs, Bridge status, usage or credentials.
- Restarting Dashboard does not duplicate either Tunnel process.
- A malformed instance ID, invalid Tunnel ID, occupied port, stale PID or missing credential fails safely without modifying another instance.
- All new lifecycle paths have automated tests; legacy API compatibility tests pass.

## Explicitly out of scope for initial release

- Cross-device synchronization of Tunnel credentials.
- Remote/LAN management of this local Dashboard.
- Automatic deletion of inactive Tunnel data.
- Shared Serena process across Tunnel instances until the Bridge/MCP ownership model is verified.
