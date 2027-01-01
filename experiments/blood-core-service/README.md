# Blood Core service pilot

This is an isolated, one-request-per-process Blood service prototype. It uses protocol v1 JSON over stdin/stdout, caps requests and responses at 4 KiB, validates response version/request identity in the Node adapter, and exposes hello, health, transition/cancel, and shutdown operations.

The pilot is deliberately not wired into production job execution and is not enabled by default. The Node job manager remains authoritative. The adapter is suitable for explicit integration tests and shadow comparisons only. Process-per-request is a temporary isolation choice, not the target throughput design.

Build with a verified Blood compiler from this directory:

```powershell
blood check
blood test --show-output
blood lint
blood build --release -o "$env:TEMP\td-blood-core-service.exe"
$env:TD_BLOOD_CORE_EXE = "$env:TEMP\td-blood-core-service.exe"
node --test ..\..\remote-mcp-bridge\blood-core-client.test.mjs
```

No production binary, installer, user data, Safety Gate, or installed TD process is modified by this package.
