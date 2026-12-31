# Phase 8.5 — Memory Forensics Results

Date: 2026-12-26
Scope: Blood experiment clone only. No production Bridge restart, installer build, or commit.

## Existing 10-minute run — per-second curve analysis

Source: `remote-mcp-bridge/phase8-stability-metrics.json` (590 samples, 600.42 seconds).

| Node metric | First | Median | P95 | Maximum | Last |
|---|---:|---:|---:|---:|---:|
| RSS | 57.0 MB | 280.1 MB | 321.5 MB | 343.1 MB | 262.9 MB |
| Heap Used | 9.3 MB | 53.1 MB | 108.0 MB | 167.8 MB | 25.7 MB |

Interpretation: RSS and heap do not rise monotonically. Heap returned close to its initial range by the end, while RSS fell from its 343.1 MB peak to 262.9 MB. Whole-run least-squares RSS slope is approximately +1.78 MB/min, but this is strongly affected by the rapid warm-up jump in the first minute; it must not be interpreted as a sustained leak rate. The existing data does not prove a leak, nor does it prove a long-term plateau.

The first sample has HTTP 409 before the first frame is available; subsequent successful samples should be evaluated separately from this startup condition.

## Re-run of native IPC test

`node native-capture-ipc.test.mjs` — PASS.

- 300/300 frames received
- 2,488,320,000 payload bytes
- 8,294,400 bytes/frame
- Sequence 1 through 300
- QPC frequency 10,000,000
- QPC span 10,958.78 ms
- Protocol errors: 0
- Process exit code: 0

## Instrumented 120-second live Native Streaming run

Output: `remote-mcp-bridge/phase8.5-memory-forensics-120s.json`.

- Duration: 120.23 seconds; stoppedEarly=false
- Native frames: 2,684; average 22.32 FPS
- HTTP 200: 117; initial pre-frame HTTP error: 1
- JPEG decode: 117/117; decode errors: 0
- Sequence regressions: 0

| Node metric | First | Median | P95 | Maximum | Last |
|---|---:|---:|---:|---:|---:|
| RSS | 56.8 MB | 272.3 MB | 356.5 MB | 373.2 MB | 372.7 MB |
| Heap Total | 12.1 MB | 87.0 MB | 133.0 MB | 188.9 MB | 80.6 MB |
| Heap Used | 9.3 MB | 41.2 MB | 95.4 MB | 138.8 MB | 41.9 MB |
| External | 4.6 MB | 36.9 MB | 63.2 MB | 72.8 MB | 54.6 MB |
| ArrayBuffers | 0.3 MB | 32.4 MB | 57.9 MB | 66.6 MB | 50.3 MB |

Native process was sampled 117 times. Its working set stayed around 28.6 MB, private bytes around 18.4 MB, and handle count stayed at 88 from first to last sample. This does not indicate native-process growth during this short run.

## Code-path findings

- IPC parser allocates one full-frame `Buffer.allocUnsafe(payloadBytes)` for each received frame and releases its reference after the synchronous `onFrame` callback returns.
- BGRA-to-JPEG conversion allocates a new RGBA buffer per frame.
- `jpeg-js` performs synchronous encoding and allocates its own working/output buffers.
- Screen stream retains the latest JPEG frame only; the latest frame replaces the previous one.
- No evidence from this run alone identifies a retained per-frame reference. The increased `external`/`arrayBuffers` values make Buffer/backing-store retention or allocator high-water behavior a priority for further isolation.

## Changes made

- `screen-stream.mjs`: diagnostic snapshot now exposes `nativePid` so the test harness can sample the actual Native Capture process.
- `native-stability-test.mjs`: records Node heap total, heap used, external memory, ArrayBuffers, and Native Capture process working set/private bytes/CPU/handle count.
- No capture algorithm, JPEG behavior, production default, or fallback behavior was changed.

## Current conclusion

**Memory stability remains UNVERIFIED.** The 10-minute trace is non-monotonic and the short instrumented run shows elevated external/ArrayBuffer usage and a high RSS plateau. Do not promote Native Capture to Production Default yet.

## Next diagnostic step

Run a longer instrumented 10-minute test with these additional metrics, then compare post-warm-up RSS/external/ArrayBuffers slopes. Add an opt-in diagnostic-only forced-GC checkpoint (not production behavior) to distinguish reclaimable V8 objects from retained references. If external/ArrayBuffers remain high after GC, capture heap/retainer evidence and isolate frame Buffer lifetime and JPEG encoder allocations before changing implementation.