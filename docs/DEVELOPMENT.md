# Development Guide

## Requirements

- Windows x64 is the primary development and runtime platform.
- Node.js 22 and npm for the root backend and MCP Bridge.
- Tauri 2 / Rust toolchain and Windows C++ build tools for desktop builds.
- PowerShell 5.1 is used by the Windows automation scripts; preserve STA behavior where required.
- Blood compiler versions are package-specific. Read the relevant `experiments/<package>/README.md`; do not assume the globally installed compiler matches the verification compiler.

## Install dependencies

From the repository root:

```powershell
npm ci --prefix remote-mcp-bridge
```

The root package currently defines `start` and `test`; the Bridge is a separate npm package.

## Run the development backend

```powershell
node server.mjs
```

Open `http://127.0.0.1:3211/ui`. The backend binds to loopback.

## Tests

```powershell
npm test
npm test --prefix remote-mcp-bridge
```

Run focused tests first when iterating. Some native/desktop integration checks require a real interactive Windows session and are not implied by the unit suite.

## Memory and handoff

Use the existing shared memory store at `docs/ai-memory/` and its revision-aware CLI. Do not create another memory store. Read `docs/ai-memory/index.md` for the supported commands and write protocol.

## Related guides

- [Build](BUILD.md)
- [Testing](TESTING.md)
- [Project structure](PROJECT-STRUCTURE.md)
- [AI memory index](ai-memory/index.md)
