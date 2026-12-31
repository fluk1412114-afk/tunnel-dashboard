# Phase 9 — Memory Optimization Results

Date: 2026-12-26
Scope: Blood clone only. No production Bridge restart, installer, commit, or default change.

## Changes

- `remote-mcp-bridge/native-capture-ipc.mjs`: reuse one payload `Buffer` per IPC connection instead of allocating a full BGRA frame (8,294,400 bytes at 1920×1080) for every frame. `onFrame` must consume `frame.pixels` synchronously; both current callers and tests do.
- `remote-mcp-bridge/screen-stream.mjs`:
  - Reuse one scratch RGBA buffer in `encodeBgraFrameToJpeg` instead of allocating ~1.6 MB per frame at 640 wide (and ~6.1 MB at 1648 wide).
  - `sendFrame` writes the multipart header, JPEG frame, and trailing CRLF separately instead of building a `Buffer.concat` copy of each frame for every subscriber.
- Tests: `native-capture-ipc.test.mjs` asserts the payload buffer is reused across frames. `native-screen-stream.test.mjs` checks pixel colors and that two consecutive encodes do not leak stale scratch data.

## Regression checks

- `node --check` on both changed modules: PASS.
- `screen-stream.test.mjs`: PASS.
- `native-screen-stream.test.mjs`: PASS (native, 116 frames, 640×360, HTTP 200).
- `native-capture-ipc.test.mjs`: PASS (300/300 frames, 2,488,320,000 bytes, 0 protocol errors, buffer identity assert passed).
- `native-recovery-test.mjs`: PASS.

## Three-minute soak (same configuration as Phase 8.7)

Command: `node --expose-gc native-stability-test.mjs --duration=180 --gc-interval=60 --output=phase9-memory-soak-180s.json`

Output: `remote-mcp-bridge/phase9-memory-soak-180s.json`.

- Actual duration: 180.35 seconds; stoppedEarly=false
- Native frames: 4,241; average 23.52 FPS (min 19, max 27)
- Sequence regressions: 0
- `/screen/latest`: 177 HTTP 200, 1 initial pre-frame response
- JPEG decode: 177/177 successful, 0 decode errors
- Native process: PID sampled, working set 28.6 → 28.6 MB, private bytes 18.4 → 18.3 MB, handles 99 → 99
- Final `source` resets to `legacy` during shutdown (same as Phase 8.6/8.7).

## Node memory comparison (MB)

| Metric | Run | First | Median | P95 | Peak | Last |
|---|---|---:|---:|---:|---:|---:|
| RSS | Phase 8.7 | 58.8 | 282.8 | 319.8 | 345.6 | 268.3 |
| RSS | Phase 9 | 58.9 | 241.7 | 273.6 | 279.4 | 229.3 |
| Heap Used | Phase 8.7 | 9.2 | 52.2 | 107.3 | 165.4 | 82.8 |
| Heap Used | Phase 9 | 9.2 | 38.8 | 80.5 | 108.5 | 12.1 |
| External | Phase 8.7 | 4.6 | 37.2 | 66.4 | 76.7 | 44.3 |
| External | Phase 9 | 4.6 | 23.5 | 36.3 | 45.3 | 23.4 |
| ArrayBuffers | Phase 8.7 | 0.3 | 32.6 | 62.1 | 72.4 | 40.0 |
| ArrayBuffers | Phase 9 | 0.3 | 19.1 | 32.0 | 41.0 | 19.1 |

Both runs used the same settings (native enabled, 640 wide, quality 45, 8 FPS tick, forced GC every 60 s).

## GC checkpoints (Phase 9)

| Time | Heap before → after | External before → after | ArrayBuffers before → after | RSS before → after |
|---|---:|---:|---:|---:|
| 60.1s | 23.5 → 8.7 MB | 16.0 → 16.0 MB | 11.7 → 9.1 MB | 230.6 → 229.3 MB |
| 120.9s | 37.7 → 8.9 MB | 23.9 → 23.9 MB | 19.6 → 9.1 MB | 270.3 → 268.8 MB |

Only two checkpoints were recorded; the 180 s checkpoint did not fire before the loop ended at 180.35 s.

## Conclusion

**Phase 9 reduced per-frame allocations and lowered the memory plateau in a 3-minute soak.** RSS median fell ~41 MB, peak fell ~66 MB, and external/ArrayBuffer peaks roughly halved while throughput rose slightly (21.29 → 23.52 FPS). GC still leaves some external memory (allocator caching; `jpeg-js` still allocates its internal working buffers each frame). Long-duration behavior and production fallback under real use are still unverified.

Next: Phase 10 — production-readiness test (start/stop, recovery, fallback), then Phase 11 — default migration with a Legacy switch.
