# Blood Beta Installer (0.5.9-beta.1)

## Purpose

Builds a side-by-side Windows NSIS installer containing the Blood 0.0.29 Core Service and Persistent Worker. The build is performed from a temporary source copy; it does not modify the installed stable TD, the stable installer, or the production Tauri resource tree.

## Safety boundary

- Product name: `Tunnel Dashboard Blood Beta`
- Tauri identifier: `com.tunneldashboard.desktop.bloodbeta`
- Version: `0.5.9-beta.1`
- NSIS installer only; MSI packaging is not part of this beta.
- Node remains the default runtime and the authority for the Safety Gate and Job Runtime.
- Blood is bundled but disabled by default. Production job execution is explicitly disabled in `blood-runtime/manifest.json`.
- The Blood adapter and worker are not wired into the production Job Manager. This installer is suitable for package/startup/health-check experimentation, not for claiming Blood-backed production job execution.
- Existing TD user data and the stable installation are not migrated, overwritten, or deleted by the build.

## Build

Prerequisites are the existing Windows desktop build toolchain, Node 22, the pinned Blood 0.0.29 verification compiler, and the two already-built Blood binaries under the current user's temporary directory.

Run from the repository root:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Build-Blood-Beta.ps1
```

The script:
1. Verifies Blood 0.0.29, both Blood source packages, and both compiled runtime binaries.
2. Runs the Blood Core Node adapter tests against the real Blood executables.
3. Creates an isolated source copy under `%TEMP%\td-blood-beta-build-*`.
4. Changes app identity and version only in that copy.
5. Builds the portable backend and Tauri NSIS installer.
6. Bundles both Blood executables, a SHA-256 manifest, and a Node health-check script.
7. Writes the installer, checksum, and build manifest under `releases/blood-beta`.

## Package validation

The build-time health check verifies:
- Blood hello and protocol identity
- Blood health response
- One deterministic queued-to-running transition
- Bounded shutdown through the Node adapter

The installer NSIS source is also inspected to confirm the unique beta app identity and inclusion of `backend/blood-runtime` files.

## Install and rollback

Install only as a separate beta application after reviewing the checksum. The stable TD installer remains available as a separate application. Uninstalling the beta should remove only the beta app identity; it must not be used as an upgrade over stable TD.

Because Blood is disabled by default, rollback from this beta package is simply to close/uninstall the beta and continue using the stable TD installation. No job-runtime switch or production data migration is performed by this beta installer.

## Current limitations

The included worker implements the deterministic protocol pilot only. It does not execute shell commands, write job records, own queue admission, perform audit writes, or replace Node's cancellation/process supervision. A successful installer and health check do not constitute production adoption approval.
