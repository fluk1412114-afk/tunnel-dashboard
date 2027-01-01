# Troubleshooting

## Dashboard does not open

1. Confirm the Dashboard process is running.
2. Check whether `127.0.0.1:3211` is listening.
3. Inspect the current startup/diagnostic logs.
4. Confirm no unrelated process owns the expected port before taking action.
5. Do not kill unknown port owners or restart active Tunnel/Bridge processes without understanding their parent/child relationships.

## Tunnel or Bridge is not ready

1. Check Dashboard status and the configured Tunnel profile.
2. Confirm the Tunnel Client owns the expected Bridge child process.
3. Inspect Bridge readiness and logs.
4. Avoid launching a duplicate Bridge manually.
5. Preserve profile and credential data while diagnosing.

## Desktop build fails

1. Read the first actionable error in the build output.
2. Verify Node/npm, Rust/Cargo and Windows C++ build prerequisites.
3. Run the relevant validation script.
4. Check that required native binaries and pinned hashes match.
5. Do not bypass integrity checks or copy stale build output into the package.

## Blood experiment does not start

1. Confirm the package is intended to run standalone; the runtime/backend pilots are not production-wired.
2. Use the exact Blood compiler/version and environment documented by that package.
3. Run `blood check`, `blood lint`, `blood test` and release build as appropriate.
4. Check the package's loopback port and process lifecycle.
5. Do not point production startup at an experimental binary without completed migration gates and approval.

## Data or credential concerns

Do not delete AppData, DPAPI material, Tunnel profiles, usage records or logs as a generic troubleshooting step. Back up and inspect only the minimum required data, keeping secrets out of command output and reports.
