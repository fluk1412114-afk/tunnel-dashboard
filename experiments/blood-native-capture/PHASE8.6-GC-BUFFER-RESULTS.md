# Phase 8.6 — 3-Minute GC & Buffer Retention Test

Date: 2026-12-26
Scope: isolated Blood experiment clone. No production Bridge restart, installer, or commit.

## Test configuration

- Runtime: Node.js 26.13.1 with `--expose-gc` (diagnostic-only forced GC)
- Duration: 180.86 seconds; stoppedEarly=false
- Native Capture feature flag enabled
- Forced GC checkpoints at approximately 60, 120 and 180 seconds
- Each checkpoint records memory immediately before and after `global.gc()`

## Streaming results

- Native frames: 4,087
- Average throughput: 22.60 FPS
- Native source observed in 176/177 one-second samples; first sample was `legacy` during startup before Native IPC connected, remaining samples were `native`.
- Sequence regressions: 0
- `/screen/latest`: 176 successful HTTP 200 responses; 1 initial pre-frame response
- JPEG decode: 176/176 successful; 0 decode errors
- Native process sampled: PID 6468 (`td-native-live.exe`)

Note: final `source` in summary resets to `legacy` during stream shutdown. Per-sample source data confirms native streaming after startup.

## Memory profile

| Metric | First | Median | P95 | Peak | Last |
|---|---:|---:|---:|---:|---:|
| RSS | 59.4 MB | 281.6 MB | 356.1 MB | 405.8 MB | 309.9 MB |
| Heap Used | 9.1 MB | 52.3 MB | 96.8 MB | 125.4 MB | 55.0 MB |
| External | 4.6 MB | 35.7 MB | 60.4 MB | 89.6 MB | 36.9 MB |
| ArrayBuffers | 0.3 MB | 30.1 MB | 55.4 MB | 85.3 MB | 32.6 MB |

## Forced GC checkpoints

| Time | Heap before → after | External before → after | ArrayBuffers before → after | RSS before → after |
|---|---:|---:|---:|---:|
| 60.5s | 8.1 → 8.1 MB | 19.9 → 19.9 MB | 15.6 → 8.3 MB | 270.2 → 270.1 MB |
| 120.9s | 50.9 → 8.3 MB | 24.0 → 15.1 MB | 19.7 → 10.8 MB | 301.8 → 257.8 MB |
| 180.2s | 8.4 → 8.4 MB | 48.7 → 12.6 MB | 8.3 → 8.3 MB | 291.7 → 291.4 MB |

Interpretation: At the second checkpoint, forced GC reclaimed about 42.6 MB of V8 heap, 8.9 MB external memory, 8.9 MB ArrayBuffers, and RSS fell about 44 MB. At the third checkpoint, external memory fell about 36.1 MB while RSS barely changed. This is consistent with substantial transient allocations and allocator high-water/retained pages; it does not show a continuously growing live JS heap. It does not completely rule out a native/external Buffer retention issue under longer runs.

## Native process resources

| Metric | First sample | Last sample |
|---|---:|---:|
| Working Set | 28.6 MB | 20.7 MB |
| Private Bytes | 18.4 MB | 18.3 MB |
| Handle Count | 91 | 91 |

No native handle growth was observed in this test.

## Regression

- `screen-stream.test.mjs`: PASS
- `native-screen-stream.test.mjs`: PASS (`source=native`, 127 frames, sequence 127, HTTP 200, JPEG 640×360)
- Node syntax checks: PASS

## Conclusion

**Phase 8.6 diagnostic test PASS; Memory Stability remains PARTIALLY VERIFIED, not Production-certified.** Forced GC proves that a meaningful portion of the heap and external/ArrayBuffer allocations is reclaimable. RSS does not fall in proportion after every GC, consistent with allocator high-water behavior. The 3-minute run does not establish a long-duration plateau or exclude every native retention scenario.

Do not switch Native Capture to Production Default yet. Recommended next step is a longer controlled soak (30 minutes) with post-warm-up slope analysis and optional heap snapshots if post-GC heap or external memory trends upward.