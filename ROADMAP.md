# Tunnel Dashboard Roadmap

Last reviewed: 2027-01-02. Current application version: 0.5.9.

This roadmap distinguishes production behavior from isolated migration work. A phase is not complete merely because a package or route scaffold exists.

## Current baseline

- Production Dashboard backend: Node.js `server.mjs`.
- Production MCP Bridge: Node.js `remote-mcp-bridge/index.mjs`.
- Shared UI: root `index.html`, reused by browser and Tauri desktop shell.
- Existing production Blood workers: native screen capture and computer control.
- Blood Runtime Phase 1: completed and verified in isolation; not wired into installed TD.
- Blood Backend Phase 2: partial; not production-wired and not API-parity complete.
- Application version in root `package.json`: 0.5.9.

## Blood migration status

| Phase | Goal | Status | Exit condition |
|---|---|---|---|
| 0 | Toolchain and migration baseline | Completed as documented | Baseline and blockers recorded |
| 1 | Blood runtime foundation and worker supervision | Completed in isolation | Build, tests and real worker lifecycle checks pass; no production switch |
| 2 | Blood HTTP backend parity | In progress / partial | All existing API routes, SSE, data behavior and UI contract parity verified |
| 3 | Blood MCP Bridge | Not started | MCP stdio/HTTP compatibility and complete tool-catalog parity |
| 4 | Authorization/security policy parity | Not started / requires fresh design review | Conformance tests, trusted boundary and no bypass demonstrated |
| 5 | Tool execution, jobs and process lifecycle | Not started | Bounded execution, cancellation, recovery and persistence verified |
| 6 | Production packaging/runtime migration | Not started | Reproducible Blood build and installer integration |
| 7 | Full regression and rollback | Not started | Full regression, soak, upgrade and rollback pass |
| 8 | Release | Not started | Explicit release approval after real installation validation |

Phase 2 endpoints returning placeholders, empty aggregates, or HTTP 501 are scaffolds, not parity-complete implementations. See `experiments/blood-backend/README.md` and `docs/BLOOD-MIGRATION-PHASE2.md`.

## Immediate priorities

1. Complete Phase 2 route-by-route against the Node backend, including SSE and real usage/latency aggregation.
2. Keep the Blood backend off by default until complete contract parity and rollback are demonstrated.
3. Reconcile the current tool authorization/security implementation with its specifications before planning Phase 4. Do not assume a specification is implemented.
4. Keep Phase 3–8 separately gated; do not bundle an unapproved production switch or release into migration work.

## Production maintenance

- Preserve user data and backward compatibility.
- Keep the browser and desktop UI shared.
- Keep native worker hashes, packaging manifests and runtime lookup paths synchronized when those binaries intentionally change.
- Record meaningful user-visible changes in `docs/CHANGELOG.md`.
- Do not claim a release is installed or validated without evidence from the target machine.

## Status vocabulary

- **Completed**: documented exit criteria were verified.
- **In progress**: implementation exists but one or more exit criteria remain.
- **Blocked**: work cannot safely proceed until a dependency or decision is resolved.
- **Planned / Not started**: no implementation claim.
