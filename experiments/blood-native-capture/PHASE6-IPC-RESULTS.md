# Phase 6 — Native Capture IPC to Node.js Bridge

## Result
Implemented and verified a local IPC path from the persistent Blood capture engine into a reusable Node.js reader in the isolated BLOOD experiment clone. No production TD Bridge files were changed.

## Transport decision
A Windows named-pipe server attempt from Node.js failed with `EACCES` in this environment. Rather than weaken permissions or introduce an external native Node dependency, the proof of concept uses a TCP loopback socket bound only to `127.0.0.1:47631`. The Blood side connects only to `INADDR_LOOPBACK`; it does not listen on a network interface. This is IPC over local TCP, not shared memory. It avoids temporary image files and is a practical transport baseline; shared memory remains a future optimization if measured throughput/latency requires it.

## Wire protocol — `tcp-loopback-v1`
Each frame is sent as a 48-byte little-endian header followed immediately by its raw BGRA32 payload:

| Offset | Size | Field |
|---:|---:|---|
| 0 | 4 | Magic `0x31444654` (`TFD1`) |
| 4 | 4 | Protocol version (`1`) |
| 8 | 4 | Width |
| 12 | 4 | Height |
| 16 | 4 | Payload bytes (`width × height × 4`) |
| 20 | 4 | Flags (currently zero) |
| 24 | 8 | Frame sequence |
| 32 | 8 | QPC capture timestamp |
| 40 | 8 | QPC frequency |

The receiver validates magic/version, dimensions, payload length, frame-size ceiling, stable QPC frequency and contiguous sequence numbers. It reconstructs each full pixel payload as a Node.js `Buffer` and invokes `onFrame({ width, height, sequence, timestampQpc, qpcFrequency, format, pixels })`.

## Files
- `native/screen_capture.c` — persistent capture plus Winsock TCP client, complete-write loop, frame header and orderly socket shutdown.
- `main.blood` — captures 300 frames, validates sequence and publishes each frame.
- `package.blood` — adds `ws2_32` and IPC FFI exports.
- `phase6-ipc-capture.exe` — built integration-test executable.
- `remote-mcp-bridge/native-capture-ipc.mjs` — reusable Node.js IPC server/reader.
- `remote-mcp-bridge/native-capture-ipc.test.mjs` — live end-to-end desktop capture test.

## Live end-to-end verification
- Blood `check`: passed.
- Blood tests: 2/2 passed (cached after an earlier full execution).
- Blood `lint`: 0 findings.
- Native executable build: passed.
- Node module/test syntax checks: passed.
- Real Windows desktop: 1920×1080 BGRA32.
- Frames received by Node: 300/300.
- Sequence received: 1 through 300, contiguous.
- Payload received: 2,488,320,000 bytes (300 × 8,294,400 bytes).
- QPC frequency: 10,000,000 ticks/second; first-to-last capture span: 10,154.96 ms (about 29.54 frames/second using 300 frames / span).
- Node received a complete 8,294,400-byte `Buffer` for every frame; no protocol errors.
- Blood process exited with code 0; stderr empty.

## Boundaries
This is an opt-in experiment. It is not wired into the installed Bridge, `index.mjs`, existing screen-stream routes, or the live TD session. It does not yet convert BGRA to JPEG or feed the existing AI vision path. The receiver is bound to loopback only and has no authentication layer; keep it local and do not expose the port. Shared memory, frame-difference filtering, production lifecycle/reconnect management, and end-to-end AI latency measurement remain future work.
