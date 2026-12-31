# Real Desktop Frame Processing Benchmark

Date: 2026-12-26
Machine: Windows 10 Pro, Intel Core i5-11400F, 24 GB RAM
Display: 1920 × 1080 (2,073,600 pixels)
Blood: 0.0.23 (release native executable)
Node.js: v26.13.1
LLVM/Clang: 23.1.7

## Input and privacy

The benchmark captured two consecutive frames from the actual primary Windows desktop, 500 ms apart, using GDI/GDI+ `CopyFromScreen`. Frames were converted to raw 32-bit BGRA buffers (8,294,400 bytes per frame). The raw desktop buffers were deleted after testing and are not included in this experiment directory. `run-screen-benchmark.ps1` recaptures temporary frames and removes them in a `finally` block.

## Same algorithm in both implementations

For each of 2,073,600 pixels, both programs:

1. Convert BGRA RGB channels to integer luminance: `(R*77 + G*150 + B*29) >> 8`.
2. Count horizontal neighboring pixels whose luminance difference is at least 24 (edge proxy).
3. Compare current-frame luminance with previous-frame luminance; count changed pixels at a threshold of 16.
4. Accumulate total absolute luminance delta.

Both programs read the same two raw files and return four values in this order: luminance sum, horizontal edge count, changed-pixel count, total frame delta.

## Correctness

Both implementations returned exactly:

`497218689,97494,88650,10700087`

- Changed pixels: 88,650 / 2,073,600 (approximately 4.28%).
- Blood unit test: passed (includes a synthetic changed-pixel assertion).
- `blood check`: passed.
- `blood test`: 1 test passed.
- `blood lint`: 0 findings.

## Performance

One warm-up per engine was discarded. Nine measured runs per engine were interleaved. Wall-clock timing includes process startup and reading both raw files; it excludes desktop capture, which is performed once before measurement.

| Run | Blood (ms) | Node.js (ms) |
|---:|---:|---:|
| 1 | 26.998 | 62.698 |
| 2 | 22.560 | 64.580 |
| 3 | 21.209 | 62.092 |
| 4 | 19.545 | 65.043 |
| 5 | 19.386 | 61.630 |
| 6 | 20.718 | 57.245 |
| 7 | 23.185 | 66.759 |
| 8 | 21.028 | 60.743 |
| 9 | 24.404 | 65.045 |

**Blood median:** 21.209 ms
**Node.js median:** 62.698 ms
**Node.js / Blood:** 2.96× for this exact two-frame CPU processing workload.

## Interpretation and limitations

This is stronger evidence than the earlier integer-only microbenchmark because it processes real desktop frame data and performs frame-to-frame change detection. Blood was about 2.96× faster in this test. This is not yet a full streaming result: capture time, continuous frame scheduling, GPU acceleration, compression, memory-copy overhead across IPC, and end-to-end AI latency were not measured. The simple luminance threshold is a change-detection primitive, not semantic vision or object recognition. The result is one machine and one desktop sample; more scenes and repeated captures are needed before production decisions.

## Reproduce

From this directory, run `powershell -ExecutionPolicy Bypass -File .\run-screen-benchmark.ps1`. The script captures two temporary frames, builds the Blood executable, runs interleaved benchmarks, validates checksums, and deletes raw frame files afterward.

## Independent repeatability check

The reusable PowerShell runner was then executed end-to-end against a fresh pair of desktop captures. It derived the reference checksum from Node.js and required every Blood and Node.js run to match it. The new capture naturally produced different frame metrics:

`496602913,51131,16764,2063091`

Nine interleaved samples per engine produced:

| Run | Blood (ms) | Node.js (ms) |
|---:|---:|---:|
| 1 | 19.539 | 57.758 |
| 2 | 21.453 | 60.710 |
| 3 | 22.639 | 72.759 |
| 4 | 20.134 | 60.804 |
| 5 | 19.283 | 58.390 |
| 6 | 19.714 | 62.562 |
| 7 | 26.089 | 56.442 |
| 8 | 19.472 | 55.020 |
| 9 | 22.981 | 65.927 |

**Repeat-run median:** Blood 20.134 ms; Node.js 60.710 ms; Node.js / Blood 3.02×. The ratio is close to the initial 2.96× result despite different desktop content. The runner also confirmed temporary frame files are deleted after completion.
