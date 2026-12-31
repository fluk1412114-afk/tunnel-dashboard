# Blood vs Node.js — CPU Microbenchmark

Date: 2026-12-26
Location: isolated Tunnel Dashboard (TD) BLOOD experiment clone
OS: Microsoft Windows 10 Pro
CPU: 11th Gen Intel(R) Core(TM) i5-11400F @ 2.60GHz
Blood: 0.0.23
Node.js: v26.13.1
LLVM/Clang: 23.1.7

## Workload and correctness

Both implementations execute the same 10,000,000-iteration unsigned 64-bit linear recurrence:

state = (state * 6364136223846793005 + i + 1442695040888963407) mod 2^64

The Blood implementation uses native u64 wrapping arithmetic. Node.js uses BigInt.asUintN(64, ...) to preserve identical unsigned 64-bit wraparound semantics. Both produced checksum 15887358261004854320; mismatch causes the measurement script to fail.

## Method

- Release-mode Blood executable; Node.js script executed by Node v26.13.1.
- One warm-up run per implementation, discarded.
- Seven measured runs per implementation, interleaved to reduce ordering bias.
- Wall-clock elapsed time measured around each process invocation. This includes process startup and, for Node.js, runtime startup/JIT effects.
- Reported statistic: median of seven samples.
- This is a synthetic arithmetic microbenchmark, not a prediction of full TD application performance.

## Results

| Run | Blood (ms) | Node.js (ms) |
|---:|---:|---:|
| 1 | 9.087 | 464.733 |
| 2 | 6.529 | 448.159 |
| 3 | 7.028 | 473.359 |
| 4 | 8.737 | 463.721 |
| 5 | 6.406 | 488.881 |
| 6 | 6.843 | 463.299 |
| 7 | 6.285 | 479.601 |

**Median Blood:** 6.843 ms
**Median Node.js:** 464.733 ms
**Node.js / Blood ratio:** 67.91x for this specific BigInt-heavy workload.

The build command was also rerun after the benchmark; warm/incremental build elapsed time: 974.452 ms. This is not a clean cold-build measurement.

## Interpretation and limits

The result demonstrates that native Blood u64 arithmetic is substantially faster than this Node.js BigInt implementation for this exact workload. It does **not** establish that Blood is 67.91x faster than Node.js generally. JavaScript Number arithmetic, typed arrays, native Node addons, I/O, image decoding, screen capture, and IPC are different workloads and must be benchmarked separately. Process startup is included in both measurements, and the Node implementation has per-iteration BigInt conversion costs.

## Validation

- lood check: passed.
- lood test: 1 test passed (cached on final validation).
- lood lint: 0 findings.
- Blood and Node.js checksums: identical.
