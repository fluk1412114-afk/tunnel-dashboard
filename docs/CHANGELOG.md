# Changelog

## 0.5.9 - 2027-01-01

- Add asynchronous PowerShell background jobs with lifecycle, cancellation, output retention, and TTL cleanup.
- Add Tool Gateway registry metadata and grouping hints, including privilege metadata for tool routing.
- Add the privileged Windows helper with a pinned SHA-256 integrity check and explicit development-mode resolver.
- Switch Windows NSIS and MSI installers to per-machine installation and secure the helper directory ACL for SYSTEM/Administrators, with standard users limited to read/execute.
- Harden MSI installation against legacy per-user AppData path detection and verify installer scope/security fragments during builds.
- Package the helper once in portable/desktop builds, verify its manifest hash, and exclude duplicate helper build trees and installer releases from portable archives.
- Bump root, desktop, and Tauri application versions to 0.5.9.

### Validation

- Root suite: 185/185 passed; native capture checks 5/5 and native frame pipeline checks 24/24 passed.
- Remote MCP Bridge suite: 67 passed, 0 failed, 1 skipped (native helper elevation test).
- NSIS and MSI 0.5.9 builds succeeded; MSI database confirms per-machine scope and the protected helper ACL custom action.
- Portable ZIP validated: 4,183 entries; one helper binary and one manifest; no duplicate helper project/build tree.
- Clean-machine installation and interactive UAC accept/cancel E2E were not performed.
## 0.5.8 - 2027-01-01

- Remove the Google Drive connector completely from the TD source: MCP tools, OAuth module, backend routes, Dashboard UI, dedicated tests, and smoke-test expectations.
- Harden Trusted Harness evidence with mandatory Bridge-issued MCP session binding, fail-closed session checks, and immediate evidence invalidation when a Harness is revoked.
- Remove LLM-callable Harness credential registration/revocation tools; keep credential provisioning out-of-band and registry inspection read-only.
- Load the persisted Harness registry before the Bridge accepts MCP calls and correct the Approval Trust Contract documentation.
- Bump the root, desktop, and Tauri application versions to 0.5.8.

### Validation

- Root test suite: 184 tests passed; native capture checks 5/5; native frame pipeline checks 24/24.
- Remote MCP Bridge suite: 54 tests passed; Claude HTTP gateway approval/session checks 17/17.

## 0.5.6 - 2026-12-27

- Add the native Windows screen-capture worker and loopback IPC frame pipeline, enabled by default with automatic fallback to legacy capture.
- Add a Dashboard setting and environment override to select native or legacy screen capture.
- Optimize BGRA-to-JPEG conversion, frame resizing, latest-frame delivery, and capture metadata/sequence reporting.
- Bundle and validate the native capture executable and `jpeg-js` dependency in portable and desktop builds.
- Expand native capture, recovery, IPC, and frame-pipeline tests and document the IPC protocol.
- Improve settings-file replacement reliability on Windows with bounded rename retries.

### Validation

- Root test suite: 81 tests passed; native capture checks passed.
- Remote MCP Bridge test suite: passed, including screen streaming, computer-use, Google Drive, and smoke tests.
