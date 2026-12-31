# Phase 4 — Native Windows Screen Capture

Date: 2026-12-26
Scope: isolated `Tunnel Dashboard (TD) BLOOD` experiment clone only
OS: Windows 10 Pro
CPU: Intel Core i5-11400F
RAM: 24 GB
Virtual desktop: 1920 × 1080 (2,073,600 pixels)
Blood: 0.0.23
LLVM/Clang: 23.1.7

## What was implemented

A native C helper compiled and linked into a Blood executable using Blood's Windows FFI support. The helper calls Windows `user32` and `gdi32` APIs:

- `GetSystemMetrics` to discover virtual desktop dimensions, including multi-monitor virtual bounds.
- `GetDC`, `CreateCompatibleDC`, and `CreateDIBSection` to prepare a top-down 32-bit BGRA capture surface.
- `BitBlt` with `SRCCOPY | CAPTUREBLT` to copy the visible virtual desktop.
- `memcpy` to copy captured pixels directly into a caller-owned Blood `Vec<u8>` buffer supplied through the FFI pointer.
- GDI resources are released after each capture; invalid dimensions and GDI failures return Win32 error codes.

Blood allocates its output frame buffer once and reuses it across ten captures. There is no Node.js process, temporary screenshot file, PowerShell worker, or JPEG encoding in the native capture path.

## Capture verification

A real desktop run completed ten consecutive captures and returned:

`CAPTURE_OK,1920,1080,8294400,10,16530275614897993721`

This verifies the dimensions, 8,294,400-byte BGRA buffer, successful frame count, and a non-zero content checksum. The checksum is expected to vary as the desktop changes.

## Benchmark method

Compared the native capture path with the same raw GDI+ capture primitive used by the existing TD PowerShell worker (`System.Drawing.Graphics.CopyFromScreen`). Both were tested at the same 1920 × 1080 desktop size for ten frames per run, nine interleaved runs per implementation.

- Native timing uses Windows QueryPerformanceCounter inside the capture loop; Blood allocates its output buffer once and reuses it for all ten frames.
- GDI+ timing uses `Stopwatch` around the existing-style loop; each frame creates and disposes a `Bitmap` and `Graphics`, matching the current TD worker's raw capture allocation pattern.
- Process startup is excluded from both reported timings.
- This is raw capture only. The existing TD worker additionally performs optional resize and JPEG/PNG encoding; those steps are not included in this capture-only comparison.

## Results

| Run | Native (ms) | TD-style GDI+ (ms) |
|---:|---:|---:|
| 1 | 316.605 | 357.134 |
| 2 | 279.282 | 356.714 |
| 3 | 320.905 | 354.210 |
| 4 | 300.921 | 346.789 |
| 5 | 326.314 | 342.301 |
| 6 | 311.648 | 347.752 |
| 7 | 297.351 | 380.107 |
| 8 | 303.369 | 362.994 |
| 9 | 289.556 | 351.161 |

**Native median:** 303.369 ms per 10 frames = 32.96 effective FPS.
**GDI+ median:** 354.210 ms per 10 frames = 28.23 effective FPS.
**Measured native improvement:** 1.17× (about 14.4% lower capture-loop time).

## Validation

- `blood check`: passed.
- `blood test`: 2/2 passed.
- `blood lint`: 0 findings.
- Native build: passed.
- Ten real desktop captures: passed.
- Nine-run comparison: passed; every run returned valid dimensions and frame counts.
- PE imports checked: `USER32.dll`, `GDI32.dll`, and `KERNEL32.dll` are present.
- Executable size: 124,928 bytes.

## Limits and next engineering work

This is a proof of native capture, not yet a production replacement for TD's screen stream. It is currently a short-lived executable that captures ten frames and exits. It does not yet expose a persistent IPC interface, frame sequence/timestamps, JPEG encoding, adaptive FPS, or control-aware scheduling. The native executable currently imports `VCRUNTIME140.dll`, which must be accounted for in future installer packaging or removed by selecting an appropriate static runtime build.

The 1.17× result applies only to raw capture on this machine and this implementation. It does not imply the complete TD streaming pipeline is 1.17× faster. The next useful work is to keep the capture process alive, reuse native GDI resources and frame buffers, expose a bounded frame handoff/IPC contract, and then benchmark end-to-end capture-to-JPEG latency against the existing worker before integrating anything into TD.

## Reproduce

Run `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File .\run-capture-benchmark.ps1` from this directory. It performs Blood check/test/lint, builds the native executable, then runs the nine-round capture comparison.
