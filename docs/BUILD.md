# Build Guide

## Portable package

Run from the repository root:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Build-Portable.ps1
```

The script validates required source/resources and pinned production binaries before creating the portable package. Treat its required-file lists and integrity checks as release contracts.

## Windows Desktop package

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Build-Desktop.ps1
```

The desktop build uses the portable staging workflow and packages the shared backend/UI as Tauri resources. It requires the documented Node/npm, Rust/Tauri and Windows native build prerequisites.

## Validation

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\Validate-Desktop.ps1
```

Run validation after relevant desktop packaging changes. Do not run installer builds for documentation-only changes.

## Blood Beta

The isolated Blood beta build workflow is in `scripts/Build-Blood-Beta.ps1`. Read `docs/BLOOD-BETA-INSTALLER.md` and the Blood package READMEs first. The Blood backend/runtime experiments are not automatically part of normal production startup.

## Integrity and safety

- Do not bypass pinned SHA-256 checks.
- If a production binary changes intentionally, update the source, expected hash, required-file lists, runtime resolver and documentation together.
- Do not package AppData, credentials, logs or local profiles.
- Keep generated output and installers out of source changes unless explicitly requested.
