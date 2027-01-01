# Blood Core persistent worker (experimental)

This isolated prototype uses one long-lived Blood process and newline-delimited JSON frames over stdin/stdout. Each frame is UTF-8 JSON followed by one LF byte. The maximum frame body is 4 KiB; an empty, malformed, oversized, or truncated frame fails the worker closed. Responses echo protocol version and request ID.

The worker is sequential by design. The Node host owns bounded admission, FIFO scheduling, request deadlines, cancellation, process supervision, restart backoff, and response validation. It remains the only authority for the TD Job Runtime and Safety Gate. This package is not registered in production and does not execute commands or access job files.

Build and test with the isolated Blood 0.0.29 compiler:

```powershell
blood check
blood test --show-output
blood lint
blood build --release -o "$env:TEMP\td-blood-core-persistent.exe"
$env:TD_BLOOD_CORE_PERSISTENT_EXE = "$env:TEMP\td-blood-core-persistent.exe"
node --test ..\..\remote-mcp-bridge\blood-core-persistent-client.test.mjs
```

No production binary, installer, installed app, user data, or compiler pin is modified.
