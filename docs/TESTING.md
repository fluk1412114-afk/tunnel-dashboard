# Testing Guide

## Root backend

```powershell
npm test
```

The root script runs the listed Node test files and then the native capture setting and frame-pipeline checks. The exact test inventory is defined by `package.json`; update this guide if that command changes.

## MCP Bridge

```powershell
npm test --prefix remote-mcp-bridge
```

For a Bridge change, run the focused test file(s) first, then the full Bridge suite when the environment permits.

## Blood packages

Use each package's own README and pinned compiler instructions:

- `experiments/blood-runtime/README.md`
- `experiments/blood-backend/README.md`
- `experiments/blood-computer-control/`
- `experiments/blood-native-capture/`

Record compiler version, `check`, `lint`, `test`, build and real-process integration separately. A successful compile does not prove runtime integration or production readiness.

## Test evidence categories

- Unit / module tests
- Contract and response-shape tests
- Live parity against the Node implementation
- Real process / IPC integration
- UI verification in browser and desktop
- Installer, upgrade and rollback verification

Never report one category as evidence for another. State skipped or unavailable checks explicitly.
