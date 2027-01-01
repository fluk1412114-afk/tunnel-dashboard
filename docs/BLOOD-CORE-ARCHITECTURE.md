# Blood Core Architecture v1

Status: Proposed architecture baseline (not an implementation claim)
Date: 2027-01-01

## 1. Objective

Make Blood the primary language for TD's deterministic native core and, after measured validation, selected runtime services. Preserve the Tunnel Dashboard name, user-visible behavior, integrations, security boundaries, Windows deployment, and existing data formats.

Blood-first is capability-driven, not a flag-day rewrite. A component moves only when Blood supports the required behavior, its host boundary is explicit, parity is demonstrated, and rollback is available.

## 2. Verified baseline

TD currently consists of a TypeScript/Vite UI, Rust/Tauri 2 desktop shell, and Node.js/ESM backend and MCP Bridge. Node currently owns Agent/tool orchestration, Safety Gate, job/task coordination, memory integration, process management, and external SDK integrations.

Blood is already used by two production native components:

- `experiments/blood-native-capture/live-service/`: Blood + C capture worker launched by `remote-mcp-bridge/screen-stream.mjs`; loopback TCP protocol handled by `remote-mcp-bridge/native-capture-ipc.mjs`.
- `experiments/blood-computer-control/`: Blood + C input worker launched by `remote-mcp-bridge/index.mjs`; loopback TCP protocol handled by `remote-mcp-bridge/blood-control-ipc.mjs`.
- `experiments/blood-native-spike/`: benchmark/spike only, not a production runtime dependency.

Portable and desktop build scripts require both production executables and verify pinned SHA-256 values. This is a production contract and must not be weakened. The root has no `package.blood` or `workspace.blood`; Blood packages are isolated. The installed compiler is 0.0.23. The live-service package currently has no matching Blood tests in its own package scope; this is not a passing test result.

Baseline run before this document: TD Node tests 186/186; native capture setting checks 5/5; native frame pipeline checks 24/24. Computer-control, native-capture and native-spike Blood packages passed their scoped checks/tests under 0.0.23.

## 3. Architecture decisions

### ADR-001 - Blood owns native/core services, not the UI

Use Blood for native workers and deterministic core services. Keep TypeScript/Vite for UI and Rust/Tauri for desktop shell/platform integration unless a separate measured case justifies migration.

### ADR-002 - Node remains the integration host during migration

Node remains responsible for MCP/provider SDKs, external integrations, UI-facing HTTP/SSE, and migration coordination. Blood services run as independently supervised child processes behind versioned contracts. This avoids replacing mature integration ecosystems prematurely.

### ADR-003 - Safety Gate remains authoritative

All authorization remains enforced at the trusted Bridge boundary. Blood receives only authorized, schema-validated, capability-scoped requests. Blood must not expose raw privileged operations or arbitrary shell execution. Any future Blood policy implementation starts in shadow/conformance mode and cannot silently replace the existing JavaScript gate.

### ADR-004 - Keep existing workers separate

Capture and computer-control remain independently versioned and supervised. Capture keeps legacy fallback. Computer-control keeps its current per-action fallback and fail-closed distinctions. Do not merge them into a single privileged daemon.

### ADR-005 - New IPC must be versioned and bounded

Every new protocol includes version, message type, request ID, bounded payload length, deadline, typed result/error, and capability-scoped operations. Use loopback or Windows named pipes with restrictive ACLs; loopback alone is not authorization. Prefer named pipes for new local-only control services only after Blood's Windows implementation is verified. Existing protocols remain compatibility contracts until versioned migration tests exist.

### ADR-006 - Pin compiler versions per package

Every production Blood package pins an exact compiler version. Upgrades require syntax/API review, package tests, binary rebuild, ABI checks, hash updates, and installer validation. Never update production artifacts merely because a newer compiler exists.

## 4. Target architecture

```text
TypeScript / Vite UI
        |
Tauri 2 shell (Rust)
        |
Node.js TD Host / MCP Bridge
  |-- Agent orchestration and external SDK adapters
  |-- MCP server, HTTP/SSE and UI integration
  |-- Safety Gate (authoritative initially)
        |
        | versioned, bounded, capability-scoped IPC
        v
Blood Core Services (incremental)
  |-- Native Capture Worker (existing)
  |-- Computer Control Worker (existing)
  |-- Core Runtime / Job Executor (candidate)
  |-- Deterministic Tool Contract Validator (candidate)
  |-- Process-supervision primitives (candidate)
  |-- Memory engine/index (later candidate)
```

Use small restartable services, not one monolithic daemon. Each service needs one responsibility, narrow API, bounded resources, health reporting, deterministic shutdown, and explicit failure policy.

## 5. Component disposition

| Subsystem | Current owner | Target decision |
|---|---|---|
| UI/views/styles | TypeScript/Vite | Keep |
| Desktop shell/installer hooks | Rust/Tauri | Keep |
| MCP and provider SDKs | Node.js | Keep as integration host |
| Agent orchestration | Node.js | Defer; introduce Blood primitives only behind contracts |
| Safety Gate/approval evidence | Node.js | Keep authoritative; consider Blood parity only after conformance suite |
| Tool metadata/schema validation | Node.js | Candidate Blood pilot behind Bridge adapter |
| Native screen capture | Blood + C | Already migrated; harden lifecycle/protocol |
| Computer input | Blood + C + Node adapter | Partially migrated; preserve verified legacy/fail-closed rules |
| Job/task state machine | Node.js | First substantial core migration candidate |
| Process management | Node/Rust/PowerShell | Defer; consider isolated Blood primitives after job pilot |
| Central Memory | Node/filesystem | Later candidate; preserve on-disk compatibility |
| Build/installer/release | PowerShell/npm/Tauri | Keep orchestration; add reproducible pinned Blood builds |
| Privileged helper | Existing native helper | Keep unchanged initially |

## 6. Blood service contract

Every new service exposes `hello`, `health`, `execute`, `cancel` (where supported), and `shutdown`. `hello` reports protocol, service/build/compiler versions and capabilities. Every response echoes request ID and protocol version and contains a status plus typed result or stable error code.

Reject unknown versions/operations, oversized or malformed frames, duplicate/stale IDs, and expired requests. No generic shell-command endpoint. Choose length-prefixed JSON or a binary schema per service only after benchmarking; do not introduce a generic RPC framework prematurely.

## 7. Migration phases and exit gates

### Phase 0 - Toolchain baseline

- Record compiler path/version/hash, target triple, Clang/lld/MSVC versions, and package pins.
- Test official Blood 0.0.29 Windows x64 in an isolated directory; do not replace installed 0.0.23 until compatibility and reproducibility are verified.
- Test both production packages against the selected compiler and establish reproducible build commands and artifact manifests.

**Exit:** both production workers build and test on Windows x64 with unchanged runtime contracts and recorded hashes.

### Phase 1 - Harden existing Blood workers

- Add explicit live-service lifecycle/protocol tests; the current package test scope is empty.
- Add real-binary integration tests for start, ready, request, stop, unexpected exit, and restart.
- Verify process provenance, executable hash, IPC bounds, shutdown, and no orphan processes.
- Preserve all existing fallback and authorization semantics.

**Exit:** Blood, native integration, and TD regression suites pass; no worker leaks.

### Phase 2 - Blood Core service pilot

- Create a separate Blood package; do not convert the whole TD repo into a Blood workspace yet.
- Implement only the service contract and a tiny deterministic operation set.
- Add a Node adapter that validates before IPC and normalizes responses.
- Add shared protocol conformance tests. Keep the service disabled by default until integration, soak, and rollback pass.

**Exit:** contract tests pass on both sides; timeout/cancel/restart are bounded; no Safety Gate bypass.

### Phase 3 - Job Runtime pilot

- Move one deterministic primitive (queue admission, state transitions, deadlines/cancellation), not all task execution.
- Preserve persisted records and status semantics.
- Run shadow comparisons against the Node implementation before enabling Blood execution.

**Exit:** no unexplained divergence in fixtures/soak tests; feature flag and rollback proven.

### Phase 4 - Expand selectively

Evaluate tool-contract validation, process supervision, and memory indexing separately. Each needs its own ADR, benchmarks, adapter, conformance tests, and rollback.

### Phase 5 - Production adoption

Build exact pinned artifacts in portable/desktop pipelines; verify SHA-256 manifests and installer resources; test installed startup, update, repair, uninstall, and portable startup. Keep legacy implementation for at least one release cycle where feasible.

## 8. Initial non-goals

- Rewriting UI in Blood or replacing Tauri/Rust.
- Replacing MCP/provider SDKs with custom implementations.
- Moving privileged operations outside the Safety Gate/helper path.
- Rewriting the backend all at once or removing Node before required integrations have tested Blood alternatives.
- Changing user data formats or memory directory layout.

## 9. Required evidence per migrated component

Record source commit, compiler/toolchain versions, build command/target, artifact SHA-256, unit/contract/integration/regression/soak results (including skipped tests), startup/memory/CPU/throughput metrics, installer/portable size delta, failure-injection results, and rollback proof. Compilation alone does not mean a component is migrated.

## 10. Risks and blockers

1. Local compiler 0.0.23 is behind upstream 0.0.29; Windows x64 remains experimental in Blood 0.x.
2. Existing Blood manifests do not pin compiler versions.
3. Live capture service package has no matching tests in its own scope.
4. Existing Node tests encode compatibility/fallback behavior and are migration contracts.
5. Production binaries are hash-pinned in multiple scripts; rebuilds require coordinated updates and packaging verification.
6. Computer-control tests intentionally keep pointer actions on the verified legacy path; not all pointer operations are production-ready in Blood.
7. Blood is pre-1.0 with changing language/API; keep packages small and upgrades explicit.

## 11. Immediate next actions

1. Inventory local Blood/compiler and Windows build dependencies, including executable hashes.
2. Verify Blood 0.0.29 in an isolated toolchain directory without changing the active compiler.
3. Compare both production packages under 0.0.23 and 0.0.29; document compatibility and Windows blockers.
4. Add live-service tests and real worker lifecycle integration tests.
5. Only then create the Blood Core package and start the Job Runtime pilot.

This document changes no production runtime behavior.

## 12. Phase 0 - 2027-01-01

The toolchain baseline was tested in isolated temporary directories. The user's installed Blood 0.0.23 compiler was not replaced and the production executables were not overwritten.

### Toolchain

- Installed compiler: Blood 0.0.23 at `%LOCALAPPDATA%\Programs\Blood\bin\blood.exe`; SHA-256 `F009F586D0C457D8CB13039A31AC25A3C4F589FBF1A258297EEAE4CD4766E3A9`.
- Latest release used for verification: Blood 0.0.29 (`v0.0.29`, 2026-12-31).
- Windows archive: `blood-0.0.29-windows-x86_64.zip`; GitHub release asset digest and downloaded SHA-256 both `d171ec135ccffc0ef69a218c25bcb349578775ad614adc26799cbc832d1388bb`.
- Compiler archive was extracted under `%TEMP%\td-blood-0.0.29-verification`; no global PATH or installed compiler changes were made.
- Clang and lld-link: LLVM 23.1.7 (`C:\Program Files\LLVM\bin`).
- MSVC: Visual Studio 2022 Build Tools, MSVC 14.44.35207; Windows SDK available. Builds were run with the x64 developer environment.

### Blood 0.0.29 package verification

| Package | Check | Test | Lint |
|---|---:|---:|---:|
| blood-computer-control | PASS | 3/3 | 0 findings |
| blood-native-capture | PASS | 2/2 | 0 findings |
| blood-native-capture/live-service | PASS | No matching tests (exit 2) | 0 findings |
| blood-native-spike | PASS | 1/1 | 0 findings |

### Release builds in temporary output directory

All three packages compiled successfully for `x86_64-pc-windows-msvc` with `--release`. Outputs were written only under `%TEMP%\td-blood-0.0.29-verification\built`.

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| td-blood-control-v2.exe | 124,416 | `BA3A8F2057D4C0DC7C3F685B807275D9676D6A64297EA4DA00F58B376601B83E` |
| td-native-capture.exe (non-live package) | 129,024 | `5D6E039D2EA5C3FEAC9C521463944C058F23B2C3D328486F214941BD9AA257C9` |
| td-native-live.exe | 127,488 | `4FC6BA2C821ED163525B0110E3F1F9681B4319FCB97FE139580BBA7463D279A9` |

Compared with the currently pinned production executables, the 0.0.29 outputs are each 1,536 bytes larger (+1.25% for computer control; +1.22% for live capture). These are new builds, not drop-in replacements: hashes differ and no production hash manifest was changed.

### Real worker smoke tests with 0.0.29 outputs

- Computer-control worker: started on an isolated loopback port, passed readiness and PID/path/start-time provenance checks, reported `fail_closed`, then shut down cleanly. No mouse or keyboard action was issued.
- Native capture worker: started through the real Bridge screen-stream module, connected over the production IPC protocol, delivered one 1920x1080 native frame, then shut down cleanly.
- Process inventory after both tests: no remaining process from the temporary 0.0.29 build directory.

### Phase 0 status

**Toolchain compatibility and build smoke gate: PASS. Production adoption gate: NOT YET PASSED.** The latest compiler can check, test, lint, build and start the existing Blood workers on this Windows x64 machine. Do not update production pins or binary hashes yet: the live-service package still lacks scoped tests, full regression/soak and failure-injection coverage are still required, and the rebuilt executables need full packaging/installer validation.

The 0.0.28 archive was also verified and built successfully during the investigation, but 0.0.29 supersedes it as the selected candidate because it is the newer official release and its outputs were also validated.


## 13. Phase 1 progress - live capture guard and tests

A first production-worker hardening change is implemented in `experiments/blood-native-capture/live-service/main.blood`:

- Added a pure `frame_byte_count` validator before allocating the pixel buffer.
- The validator rejects zero dimensions and any BGRA32 frame above 64 MiB, matching the Bridge IPC receiver's `maxFrameBytes` limit.
- This prevents allocating a frame that the receiver will reject and avoids attempting an unchecked `width * height * 4` allocation.
- The native worker now uses the validated byte count for allocation, capture capacity, and IPC publication.
- Performance-counter frequency is checked before initializing capture; elapsed-time division is reached only when the frequency is non-zero.
- Added four Blood tests covering ordinary dimensions, the exact 64 MiB boundary, zero dimensions, and oversized dimensions.

Verification after this change:

| Verification | Result |
|---|---:|
| Blood 0.0.23 test/check/lint | 4 tests passed; check passed; 0 lint findings |
| Blood 0.0.23 Windows x64 release build | PASS; 125,952 bytes |
| Blood 0.0.29 test/check/lint | 4 tests passed; check passed; 0 lint findings |
| Blood 0.0.29 Windows x64 release build | PASS; 127,488 bytes; SHA-256 `BE12B45CD40DD8CC4CB12631B60882B18DB336BEA05F68102006A2B27A25C9C4` |
| Real Bridge capture smoke using the rebuilt 0.0.29 executable | PASS; 2 native frames at 1920x1080; clean shutdown |
| Temporary Blood worker process check | PASS; no leftover worker |
| TD `npm test` after the source change | 186/186 passed; native capture setting 5/5; native frame pipeline 24/24 |

This is an initial guard/test improvement, not completion of Phase 1. Still required: repeated start/stop and crash/recovery tests using the rebuilt artifact, malformed/truncated IPC and size-limit failure injection, sustained capture soak, and installer/portable packaging validation. No production executable or pinned production SHA-256 was changed.

### Extended Phase 1 integration verification

The reusable readiness test harness now accepts `TD_TEST_NATIVE_CAPTURE_EXE` and `TD_TEST_METRICS_PATH`, allowing a temporary compiler output to be exercised without replacing the production binary or overwriting the repository's existing metrics file.

The full readiness run against the rebuilt Blood 0.0.29 executable passed all six scenarios:

1. Default native mode: worker connected and returned a 640x360 JPEG through the authenticated HTTP endpoint.
2. Quick stop/start: a new native PID connected and the old worker exited.
3. Native worker crash: the Bridge switched to legacy capture and continued serving frames.
4. Explicit legacy mode: no native worker was used.
5. Missing executable: automatic legacy fallback worked.
6. Five start/stop cycles: every cycle connected to native capture and released its worker.

The two native IPC protocol test scripts also passed (6 resolution cases and 2 frame/protocol cases, including a deliberate protocol error). The readiness metrics were written under `%TEMP%`, and the post-run process check found no temporary Blood worker left alive.

### Phase 1 progress - IPC failure injection

Added `remote-mcp-bridge/native-capture-ipc-failure.test.mjs` and included it in the Bridge test script. The tests exercise rejection from the fixed-size header before payload allocation, invalid magic, unsupported protocol version, QPC frequency changes, truncated payload on sender disconnect, and idle timeout cleanup.

Verification on 2027-01-01:

| Suite | Result |
|---|---:|
| Native capture IPC failure-injection tests | 7/7 passed |
| Existing native capture IPC tests | PASS |
| Existing native capture resolution/restart cases | 6/6 passed |
| `npm test --prefix remote-mcp-bridge` | 74 passed, 1 pre-existing skipped, 0 failed |
| Root `npm test` | 186/186 passed; capture setting 5/5; frame pipeline 24/24 |
| `git diff --check` | PASS |

The failure-injection cases confirm that malformed or oversized headers are rejected before allocating the declared frame, incomplete payloads are reported, and idle connections are closed and removed from the active-client count. These tests do not yet constitute a sustained native capture soak or installer/portable packaging validation. Production executables and their pinned hashes remain unchanged.### Phase 2 progress - Blood Core service pilot

Created `experiments/blood-core-service` as a separate Blood package. The pilot implements a versioned v1 JSON request/response contract with request IDs, a 4 KiB inbound frame cap, typed status/error fields, and hello/health/transition/shutdown operations. The Node adapter independently validates operation allowlists, request size, response size, protocol version, and echoed request identity; it uses `spawn` with `shell: false` and a bounded timeout. Cancellation is represented as a deterministic transition event.

The prototype uses one short-lived process per request. This avoids introducing a long-lived IPC lifecycle before the protocol is proven, but has startup overhead and is not a production throughput design. The adapter is not registered as an MCP tool and is not connected to the live Job Manager. The existing Node host and Safety Gate remain authoritative.

Initial verification with isolated Blood 0.0.29: check passed; 3 Blood tests passed; lint reported one advisory (`unused_needs`, subsequently removed); release build succeeded. Four real-binary Node contract tests passed, covering hello/health, transitions/cancel, deadlines/terminal states, shutdown, and local request-size rejection. Production binaries, compiler pins, installer resources, and user data were untouched.

### Phase 3 progress - Job Runtime shadow pilot

The only candidate moved into the Blood pilot is the deterministic state-transition primitive. Queue admission, process spawning, output persistence, TTL cleanup, recovery, audit logging, cancellation process-tree termination, and all persisted job records remain in the existing Node manager. The Blood implementation is therefore not allowed to execute commands or mutate job files.

Next verification compares Blood transition results with a Node reference over fixed fixtures and edge cases. Production execution remains disabled; any divergence blocks adoption.

### Phase 4 assessment

Tool-schema validation, process supervision, and memory indexing are not migrated in this increment. Their current Node implementations have broader integration and security responsibilities; no benchmark or conformance evidence currently demonstrates a Blood advantage. They remain deferred rather than being migrated speculatively. No additional runtime surface or Safety Gate path was changed.

### Phase 5 production adoption gate

Not passed. This pilot does not justify compiler pinning, production binary replacement, installer/portable packaging changes, or enabling Blood job execution. Required future gates include sustained IPC/latency benchmarks, malformed/oversized/timeout/restart injection, full job-state fixture parity and soak, Windows packaging/installed-update/repair/uninstall/portable validation, rollback proof, and review of exact compiler/toolchain pins. The isolated prototype is retained for further evaluation only.
### Final Phase 2/3 verification update - 2027-01-01

- Blood 0.0.23: `check` PASS, 3/3 tests PASS, lint 0 findings.
- Blood 0.0.29: `check` PASS, 3/3 tests PASS, lint 0 findings.
- Blood 0.0.29 release build in `%TEMP%`: PASS; SHA-256 `2ED675C7FCD57DC26B896C49E57FB45901115BF9AA413991A242312121FE85DC`. The artifact is temporary and is not copied into any TD runtime or installer directory.
- Node adapter against the actual compiled Blood executable: 5/5 tests PASS. The shadow test compared 16 fixed state/deadline fixtures against a Node reference with no divergence.
- `npm test --prefix remote-mcp-bridge` with `TD_BLOOD_CORE_EXE` set to the isolated temporary binary: see recorded run output; all executed tests passed, with one existing skip.
- Root `npm test`: 186/186 PASS; native capture setting 5/5; native frame pipeline 24/24.
- `git diff --check`: PASS.

The adapter test is an opt-in integration test: ordinary test runs skip it when no isolated binary path is supplied. This avoids silently relying on a developer-local compiler output. No production binary, manifest hash, compiler pin, installer, installed application, or user data was changed. Phase 5 remains explicitly NOT ADOPTED; the pilot has not passed soak, performance, packaging, or rollback gates.
### Phase 2 hardening - adapter validation and protocol failure tests

The Node adapter now validates `maxResponseBytes` against the protocol ceiling, constrains state/event UTF-8 sizes to 128 bytes, requires non-negative safe-integer timestamps/deadlines, and checks the complete response shape (version, request ID, status, result, error code). It also handles stdin stream errors and bounds captured stderr. The adapter remains opt-in and is not part of production tool registration.

Added real-binary failure tests: a raw request exceeding 4 KiB is rejected by the Blood process (non-zero exit; fail-closed), and an unsupported protocol version returns a structured `unsupported_version` response. The client rejects malformed local arguments before process creation. Blood 0.0.29 binary integration suite: 7/7 passed.

### Phase 5 evidence - initial process-per-request latency sample

Measured the isolated Blood 0.0.29 executable via the Node adapter on this Windows host. Fifty sequential health requests: p50 17.08 ms, p95 20.92 ms, max 23.73 ms. Sixteen concurrent requests: p50 36.74 ms, p95/max 52.28 ms, total wall time 72.76 ms. These are a small local smoke sample, not a statistically rigorous benchmark or production capacity claim. The results demonstrate noticeable process startup overhead and support keeping the current one-request-per-process adapter out of the hot path until a persistent bounded IPC design is benchmarked.

No temporary Blood process remained after the run. The compiled executable remains in `%TEMP%` with SHA-256 `2ED675C7FCD57DC26B896C49E57FB45901115BF9AA413991A242312121FE85DC`. No production packaging or compiler pin was changed.
### Extended Phase 5 pilot load sample - 2027-01-01

A further sequential run completed 200/200 real Blood health requests through the Node adapter in 3,689.48 ms (18.45 ms mean per request). No child process remained after completion. Combined with the earlier 50-request latency sample and 16-way concurrency sample, this confirms the prototype is functionally stable for short local trials but incurs process-start overhead. It is not suitable as a high-frequency Job Runtime hot path in its current process-per-request form. A persistent worker would require a separately specified framed/line-delimited protocol, bounded queues, cancellation semantics, restart supervision, and soak/failure tests before any production wiring.

The Bridge test script now includes both native capture IPC failure-injection tests and the Blood Core integration test. When `TD_BLOOD_CORE_EXE` is not provided, the Blood integration test is skipped explicitly; normal CI does not depend on a machine-local temp binary.

### Phase 6 - persistent Blood worker and framed IPC prototype

Added an isolated package at `experiments/blood-core-persistent`. Blood 0.0.29's documented `std.sys.Stdio.read_in` API supports repeated reads from stdin, so a persistent stdin/stdout worker could be implemented without inventing an unsupported streaming API. The protocol is newline-delimited JSON (one UTF-8 JSON object plus LF per frame), protocol v1, with a 4 KiB maximum frame body. The worker processes frames sequentially and keeps the process alive until an explicit shutdown frame or EOF.

The Blood worker rejects empty, malformed, oversized and truncated frames by terminating non-zero. Each response includes protocol version, request ID, status, result and error code. It does not open files, spawn commands, or own Job Manager state.

The Node adapter in `remote-mcp-bridge/blood-core-persistent-client.mjs` provides:
- FIFO admission with a bounded queue and explicit queue-full rejection.
- One in-flight request per worker, with response/request identity validation.
- Request deadlines, queued-request cancellation, and fail-closed in-flight cancellation (terminates the worker because the request outcome is uncertain).
- Worker exit detection, bounded restart backoff, and preservation of requests that had not yet been sent. An in-flight request is never replayed automatically.
- Bounded request/response frames, bounded stderr capture, explicit shutdown and process cleanup.

This is still an experimental adapter. It is not registered in the production MCP tool registry and is not connected to the live Job Manager. The Node host remains authoritative for the Safety Gate, queue admission policy, process execution, persistence, cancellation of real processes, and audit.

#### Phase 6 verification

Using the isolated Blood 0.0.29 compiler and a temporary Windows x64 release binary:
- Blood `check`: PASS.
- Blood tests: 1/1 PASS.
- Blood lint: 0 findings.
- Release build: PASS; temporary artifact SHA-256 `117722D14734AA6B0616CAF1B48427B5DF4BCA44E80B32F5E1B905AA60B2FB98`.
- Persistent integration tests: 9/9 PASS, including one-process/multiple-frame operation, FIFO correlation, bounded queue, queued and in-flight cancellation, crash/restart, request timeout, 1,000-request soak, and malformed/empty/oversized/truncated frame rejection.
- Crash/restart scenario repeated five additional times: 5/5 PASS.
- 1,000 sequential transition requests completed in approximately 46 ms in the test run, with no worker PID change or restart.
- No temporary Blood worker remained after the test suite.

#### Initial local latency comparison

A small same-host smoke comparison measured the existing process-per-request adapter over 50 health requests and the persistent adapter over 1,000 health requests (after one warm-up request):

| Mode | Requests | p50 | p95 | Mean | Sequential throughput |
|---|---:|---:|---:|---:|---:|
| One process per request | 50 | 17.60 ms | 22.23 ms | 18.11 ms | 55.2 req/s |
| Persistent worker | 1,000 | 0.021 ms | 0.043 ms | 0.024 ms | 41,474 req/s |

The persistent result removes per-request process startup and is a strong indication that the IPC prototype addresses the measured startup bottleneck. These figures are not a production benchmark: sample sizes differ, the worker performs only a tiny deterministic operation, and this does not measure contention, CPU/memory under load, queue saturation, Windows service supervision, or real Job Runtime work. Do not use the ratio as a production capacity claim.

#### Phase 6 status and remaining gates

**Persistent IPC prototype: PASS. Production adoption: NOT APPROVED.** Before considering any production wiring, still require broader soak and concurrency/load tests, additional fault injection against slow/faulty Blood worker binaries, restart/backoff exhaustion behavior, memory/CPU monitoring, security review of protocol parsing, Windows packaging and installed/portable validation, and rollback evidence. The one-shot adapter and this persistent adapter both remain experimental.

### Phase 7 - bounded load, concurrency, and resource soak (2027-01-01)

The persistent adapter was exercised against the temporary Blood 0.0.29 Windows x64 executable. No installed or production executable was used.

- Bridge regression suite with `TD_BLOOD_CORE_PERSISTENT_EXE` set: 83 passed, 2 skipped, 0 failed. The skipped cases are existing opt-in tests without their separate test binaries.
- A 10,000-request concurrent-caller run (128 callers per batch; adapter queue limit 256) completed with 0 failures, 0 worker restarts, and an empty queue at completion. Total elapsed time was 197.52 ms; measured p50 1.119 ms, p95 2.234 ms, p99 22.155 ms, and 50,628 requests/s. This is a short in-process benchmark and is not directly comparable to the earlier 1,000-request sample because caller concurrency and measurement method differ.
- A 60-second exploratory soak completed 4,069,888 requests with no failures or worker restarts. That first run retained every latency sample and therefore inflated Node harness memory (about 275.6 MB peak working set); it is not used as a resource baseline.
- A corrected 30-second soak capped retained latency samples at 100,000 and completed 2,017,536 requests with 0 failures and 0 restarts. Throughput was 67,249 requests/s; sampled p50 0.998 ms, p95 1.911 ms, p99 2.452 ms. Node peak working set was about 119.4 MB (test harness plus client); worker peak working set was about 3.1 MB. Sampled cumulative CPU was about 23.2 seconds for Node and 8.1 seconds for Blood worker during the 30-second interval. These resource figures are host/process samples, not controlled benchmarks.
- Missing-executable fault injection failed closed with `ENOENT`, no worker PID, and no orphan process. Existing integration tests also cover worker crash/restart, in-flight cancellation, timeout, malformed/oversized/truncated frames, and queue saturation.
- After every run, no `td-blood-core-persistent` temporary worker remained. The installed `td-blood-control-v2` process was observed separately and left untouched.

#### Phase 7 interpretation and remaining limitations

The bounded-load run demonstrates stable request correlation and no worker churn under this deterministic transition/health workload. The measured throughput is not a claim about real Job Manager throughput: the worker performs a tiny in-memory operation, there is one in-flight request per worker, and this test does not represent command execution, disk persistence, audit writes, or production contention.

The adapter currently uses a fixed exponential restart backoff capped at two seconds and request deadlines as the ultimate bound; it does not expose a configurable maximum restart-attempt budget or circuit-breaker state. Missing-executable injection failed closed quickly, but repeated crash-loop/circuit-breaker policy needs an explicit design before production supervision. Worker resource sampling was brief and performed by polling Windows process metrics; longer-duration leak detection and controlled CPU comparisons remain outstanding.

**Phase 7 load/soak prototype: PASS for the tested local workload. Production adoption: NOT APPROVED.** Continue to keep the Blood worker out of the production Job Manager and preserve Node as the Safety Gate and execution authority. Do not change production packaging or installed TD based on these results.
