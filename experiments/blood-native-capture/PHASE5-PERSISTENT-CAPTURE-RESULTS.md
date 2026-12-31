# Phase 5 — Persistent Native Capture Engine

## Scope
Implemented and validated in the isolated `Tunnel Dashboard (TD) BLOOD` experiment clone. The TD main repository and installed Bridge were not changed.

## Architecture
- Added a persistent native capture context in `native/screen_capture.c`.
- `td_capture_init` acquires the desktop DC, creates one memory DC and one top-down 32-bit DIB section, and keeps those GDI resources alive for the capture session.
- `td_capture_next` reuses the same GDI resources, performs `BitBlt`, copies BGRA32 pixels into the caller-owned reusable buffer, then returns a monotonically increasing frame sequence and a QPC capture timestamp.
- `td_capture_close` restores the original selected GDI object and releases the bitmap, memory DC, and screen DC.
- Blood owns one reusable output `Vec<u8>` for the whole run. No per-frame GDI object creation/destruction and no per-frame output-buffer allocation occur.
- The current experiment is a bounded capture executable, not yet an always-on service and not yet connected to Node.js/TD. IPC/shared memory integration is a later phase.

## Validation
- `blood check`: passed.
- `blood test`: 2/2 passed.
- `blood lint`: 0 findings.
- Native build: passed (`phase5-stability.exe`).
- Real desktop capture: 1920×1080, BGRA32, 8,294,400 bytes/frame.
- Five-minute stability run: 10,800 consecutive frames completed successfully.
- Every returned sequence was checked in-process against the expected next sequence; final sequence was 10,800.
- QPC measured total elapsed time 303.078472 seconds and first-to-last capture span 303.041748 seconds, approximately 35.63 frames/second over the full run.
- Final frame checksum: `6819580620957908528`.
- No error output; explicit close completed successfully.
- During a 55-second process observation, working set remained 29,683,712 bytes and handle count remained 80; CPU time increased while the process continued capturing. This is a sampled observation, not a claim that memory/handles were continuously sampled for all five minutes.

## Files
- `native/screen_capture.c` — persistent GDI capture context and lifecycle.
- `main.blood` — 10,800-frame validation run, reusable buffer, sequence/timestamp checks.
- `package.blood` — FFI symbols and Windows link dependencies.
- `phase5-stability.exe` — built five-minute validation executable.
- `phase5-stability.log` / `phase5-stability.err` — captured run output.

## Limitations / next phase
This phase proves persistent native capture and stable sequence/timestamp delivery inside one process. It does not yet expose frames to the Node.js Bridge, implement IPC/shared memory, perform frame-difference detection, or measure end-to-end AI vision latency. Next step is a local IPC transport (preferably shared memory plus synchronization, or a named pipe if that proves simpler and safer) and a Bridge-side reader, still behind an opt-in experiment flag.
