# Changelog

## 0.5.6 — 2026-12-27

- Add the native Windows screen-capture worker and loopback IPC frame pipeline, enabled by default with automatic fallback to legacy capture.
- Add a Dashboard setting and environment override to select native or legacy screen capture.
- Optimize BGRA-to-JPEG conversion, frame resizing, latest-frame delivery, and capture metadata/sequence reporting.
- Bundle and validate the native capture executable and `jpeg-js` dependency in portable and desktop builds.
- Expand native capture, recovery, IPC, and frame-pipeline tests and document the IPC protocol.
- Improve settings-file replacement reliability on Windows with bounded rename retries.

### Validation

- Root test suite: 81 tests passed; native capture checks passed.
- Remote MCP Bridge test suite: passed, including screen streaming, computer-use, Google Drive, and smoke tests.
