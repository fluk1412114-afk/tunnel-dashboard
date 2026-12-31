# Multi-Tunnel Architecture & Delivery Plan

## Status

**Implementation in progress — Multi-Tunnel core and initial UI are implemented.** The Legacy Default remains on its original profile and port `25836`. Additional instances use independent profiles, ports, PID/log/status files, DPAPI credentials, Bridge data directories, and Bridge handover identities. The UI currently supports add/list/start/stop; live two-Tunnel concurrency still requires verification with a second real Tunnel ID and API Key.

## Verified current constraints

- `server.mjs` uses one fixed Tunnel Client profile under `%APPDATA%\tunnel-client\remote-mcp.yaml`.
- The health listener is fixed at `127.0.0.1:25836`.
- One PID file, Tunnel log, Bridge status file, startup state and reconnect state are shared.
- `startTunnel`, `stopTunnel`, `status`, Auto Reconnect and watchdog logic are global single-instance operations.
- The Bridge command is launched by Tunnel Client as an MCP stdio child process. Bridge activity, usage, session context and readiness files currently use shared paths.
- The API Key is currently stored as one machine-protected credential, not selected per Tunnel.
- The Legacy Default still exposes the original Tunnel ID and Start/Stop/Restart controls for backward compatibility. A Multi-Tunnel panel adds named instances and per-instance Start/Stop controls.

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
6. Allocate unique local ports and pass the correct profile/instance environment to each Tunnel Client. Only the Legacy Bridge owns host-global desktop services (desktop input, Blood worker, screen stream/native capture); additional Tunnel Bridges are MCP-only so ports 38472, 38473, 47631 and 47632 are not duplicated.
7. Bridge process environment must namespace all mutable paths (activity, usage, context, status) by instance. Keep Serena project selection explicit; do not silently share mutable session state.
8. API Key encryption remains DPAPI machine-bound. Credential rotation for one instance must not change another instance's key.
9. UI must display the selected instance clearly before destructive actions and show independent state per instance.
10. Preserve the current API routes as compatibility aliases to the legacy default instance during migration.

## Delivery phases

### Phase 1 — Multi-Tunnel Core (implemented; live concurrency pending)

- Added `multi-tunnel.mjs` with a registry that imports the existing profile as `Legacy Default` without changing the profile, credential, port, PID, or running process.
- Added instance creation with validated names/IDs, unique port allocation (`25837–25936`) checked against both registry and actual listeners, per-instance profile/PID/log/status paths, and DPAPI LocalMachine credentials.
- Added per-instance process ownership checks before stop, readiness checks, operation locks, and Auto Reconnect after three failed health checks with bounded backoff (up to 12 attempts). Authentication/rate-limit responses pause reconnect.
- Namespaced Bridge activity/usage/session files and Windows named-pipe handover identity using the instance ID.
- Preserved the existing single-instance API routes as the Legacy Default controls.
- Added assert-based tests for input validation and port allocation. Process/PID isolation and live concurrent Tunnel behavior still need an end-to-end test.
- Registry migration does not start additional instances.

### Phase 2 — Multi-Tunnel UI (initial slice implemented)

- Added a Multi-Tunnel panel to add a named Tunnel, list each instance and show its independent port/PID/readiness, and start/stop non-legacy instances.
- Kept the Legacy Default visible as the first/default card and retained its existing controls.
- Rename and configuration editing are available through the local API but not yet exposed as UI controls. Delete is intentionally omitted so logs, backups, and credentials cannot be removed accidentally.
- Per-instance log viewing/filtering and richer Serena status are follow-up work.

### Phase 3 — User Documentation (initial guide updated)

- Updated the Thai user guide with Multi-Tunnel creation, per-instance start/stop, Auto Reconnect, port range, and storage locations.
- Kept the existing Portable and Source installation instructions.
- Safe removal instructions remain deferred because the UI intentionally has no delete action.
- Screenshots remain deferred until the user explicitly requests UI inspection.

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
