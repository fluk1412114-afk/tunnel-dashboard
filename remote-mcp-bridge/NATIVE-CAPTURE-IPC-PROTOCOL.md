# Native Capture IPC Protocol v1

Transport: TCP loopback, `127.0.0.1:47631`.

A stream consists of repeated records: a 48-byte little-endian header followed by `payload_bytes` of raw BGRA32 pixels. Header fields are documented in `PHASE6-IPC-RESULTS.md`.

The receiver must validate magic `0x31444654`, version `1`, dimensions, exact `width * height * 4` payload length, configured maximum frame size, contiguous sequence numbers and a stable nonzero QPC frequency. QPC timestamps are monotonic capture timestamps, not wall-clock timestamps.

The sender is a TCP client and connects only to `INADDR_LOOPBACK`. The Node.js receiver must bind only to `127.0.0.1`; do not expose this unauthenticated experimental endpoint to LAN or the internet.

## Runtime switch

Native capture is selected in Dashboard Settings (Overview + Settings -> Performance & Resource Settings -> "ใช้ Native Screen Capture"). The choice is stored in `dashboard-settings.json` and read by `screen-stream.mjs` when the next screen stream starts, so no app restart or environment variable is needed. `TUNNEL_DASHBOARD_NATIVE_CAPTURE=0` or `=1` still overrides the setting (tests use it). The Bridge paces native IPC reads to the stream FPS with TCP backpressure, so the fast native sender blocks between frames instead of flooding the process. Native BGRA frames are cached raw: JPEG encoding runs immediately only for a live MJPEG viewer, while other frames are encoded on demand in `latest()` / `/screen/latest`. Unchanged raw frames skip JPEG encoding. If the native executable is missing or the native process fails, the stream falls back to legacy capture automatically without a Bridge restart. The native executable connects to the fixed port `47631`; `TUNNEL_DASHBOARD_NATIVE_CAPTURE_PORT` must match it.
