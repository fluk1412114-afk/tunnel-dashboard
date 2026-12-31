# Phase 8.7 — Three-Minute Native Capture Soak

Date: 2026-12-26
Scope: Blood clone only. Duration intentionally limited to 3 minutes per user direction.

## Run configuration

- Node.js 26.13.1 with diagnostic `--expose-gc`
- Native Capture enabled
- Configured duration 180 seconds; actual 180.88 seconds
- Forced GC every 60 seconds
- No production Bridge restart, installer, or commit

A 30-minute run was briefly started before the user narrowed the requested duration. It was gracefully interrupted using SIGINT to the test harness PID only. The 3-minute run below is the completed authoritative run; no 30-minute result is claimed.

## Streaming

- Native frames: 3,850
- Average overall frames/sec: 21.29
- Per-sample source: 176 native samples, 1 startup legacy sample
- Sequence regressions: 0
- `/screen/latest`: 176 HTTP 200, 1 initial pre-frame response
- JPEG decode: 176/176 successful, 0 decode errors

## Node memory (MB)

| Metric | First | Median | P95 | Peak | Last |
|---|---:|---:|---:|---:|---:|
| RSS | 58.8 | 282.8 | 319.8 | 345.6 | 268.3 |
| Heap Used | 9.2 | 52.2 | 107.3 | 165.4 | 82.8 |
| External | 4.6 | 37.2 | 66.4 | 76.7 | 44.3 |
| ArrayBuffers | 0.3 | 32.6 | 62.1 | 72.4 | 40.0 |

## GC checkpoints

| Time | Heap before → after | External before → after | ArrayBuffers before → after | RSS before → after |
|---|---:|---:|---:|---:|
| 60.7s | 50.7 → 8.0 MB | 32.6 → 15.1 MB | 28.2 → 8.3 MB | 275.5 → 256.7 MB |
| 120.9s | 36.8 → 8.2 MB | 31.7 → 31.7 MB | 27.4 → 10.1 MB | 302.3 → 291.9 MB |
| 180.4s | 65.5 → 22.5 MB | 38.8 → 19.9 MB | 34.5 → 15.6 MB | 261.1 → 240.8 MB |

GC reclaimed significant JS heap and ArrayBuffer memory at each checkpoint. External memory was not reduced at checkpoint 2, but fell by about 18.9 MB at checkpoint 3. This suggests temporary allocations are reclaimed in part, while some external backing stores/allocator pages remain live or cached between collections. This short run cannot distinguish all allocator caching from retained references.

## Native process

PID 6484 (`td-native-live.exe`):
- Working Set: 28.6 → 29.5 MB
- Private Bytes: 18.4 → 18.4 MB
- Handle Count: 91 → 91

No meaningful native private-memory or handle growth was observed.

## Protocol and regression

- `native-capture-ipc.test.mjs`: PASS, 300/300 frames, 0 protocol errors, 2,488,320,000 bytes, sequence 1–300.
- `screen-stream.test.mjs`: PASS.
- `native-screen-stream.test.mjs`: PASS.

## Conclusion

**Three-minute soak: PASS. Memory behavior: improved evidence, still not production-certified.** The JS heap and ArrayBuffers are demonstrably reclaimed by forced GC; Native process private bytes and handles remained stable. RSS and External fluctuate, and some external allocations persist through a GC checkpoint. No monotonic leak is established by this run, but a 3-minute sample cannot prove long-term stability.

Keep Native Capture behind its feature flag; do not promote it to Production Default based on this test alone.