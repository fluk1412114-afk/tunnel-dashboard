# Release Procedure

## Preconditions

- Confirm the intended version in root `package.json`, desktop/Tauri version files and changelog.
- Confirm the working tree contains only intended release changes. Preserve unrelated user work.
- Run relevant root and Bridge tests.
- Run packaging validation and build the requested artifacts.
- Inspect installer contents, required resources, pinned hashes and installation scope.
- Confirm upgrade behavior preserves existing AppData and user profiles.
- Perform real installation and smoke tests on the target Windows environment when the release requires them.

## Release sequence

1. Review the full diff and `git diff --check`.
2. Update `docs/CHANGELOG.md` with verified changes and validation evidence.
3. Build and validate portable/desktop artifacts using `docs/BUILD.md`.
4. Commit only when explicitly authorized.
5. Create a version tag only when explicitly authorized.
6. Push and publish GitHub release assets only when explicitly authorized.
7. Record artifact names, hashes, installation checks and known limitations.

## Approval boundary

Build, install, commit, tag, push and publish are separate actions. Approval for one does not imply approval for the others. Do not release experimental Blood services as production unless their migration gates and a separate production/release approval are satisfied.

## Rollback

Keep the previous known-good installer/artifacts and preserve user data. Document the exact rollback path and verify it before declaring rollback readiness.
