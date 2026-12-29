# Known issues

## MEMORY-001 — Remote tool registration pending

- Status: open
- Impact: Agents without local filesystem access cannot call memory operations.
- Next step: Define and implement a server adapter when required.

## MEMORY-002 — Interrupted multi-file writes

- Status: open
- Impact: A process interruption can leave a handoff archive and current record at different stages.
- Next step: Inspect the session record and current revision before retrying completion.

## MEMORY-003 — External writers

- Status: open
- Impact: Editors and sync tools do not honor the CLI lock.
- Next step: Coordinate external edits and reread revisions before writing.