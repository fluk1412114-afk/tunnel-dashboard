# Contributing to Tunnel Dashboard

## Before changing files

1. Read `AGENTS.md`.
2. Read `docs/ai-memory/index.md` and `docs/ai-memory/core.md`; follow only relevant topic references.
3. Inspect the current source, callers, tests, configuration and packaging references for the change.
4. Check `git status --short --branch`. Preserve unrelated and pre-existing user changes.
5. Use `.agents/skills/td-source-audit/SKILL.md` to keep source inspection focused.

## Engineering rules

- Make the smallest complete change consistent with the existing architecture.
- Keep the shared UI as the single UI implementation for browser and desktop.
- Do not introduce a second backend or duplicate Bridge lifecycle.
- Keep user data and credentials outside the repository.
- Treat process control, privileged operations, tool authorization and IPC as security-sensitive boundaries.
- Do not change production runtime selection, installer behavior, release artifacts or user data without explicit scope and approval.
- Do not treat experimental Blood packages as production integrations.

## Tests and verification

- Run the narrowest relevant tests first.
- For changed Node ESM files, run `node --check <file>`.
- Root suite: `npm test`.
- Bridge suite: `npm test --prefix remote-mcp-bridge` (or run from that package when appropriate).
- Blood packages: use the exact compiler version and commands recorded in that package README.
- Packaging changes require the relevant build/validation scripts; do not run expensive installer builds for documentation-only changes.
- Report commands and actual results. Distinguish unit tests, parity tests, live runtime checks and manual UI verification.

## Git and delivery

- Do not reset, stash, discard or overwrite unrelated work.
- Do not commit, tag, push or publish unless explicitly requested.
- Review `git diff --check`, the complete diff and `git status` before handing work back.
- Update the relevant docs when behavior, architecture, commands or migration status changes.
