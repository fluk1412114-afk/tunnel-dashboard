# Known issues

## MEMORY-001 — Live Bridge verification

- Status: open
- Impact: The adapter is registered in source and tested in isolation. A running Bridge may still use the previous version.
- Next step: Restart the Bridge through the normal TD workflow and confirm the tool catalog.

## MEMORY-002 — Interrupted multi-file writes

- Status: open
- Impact: A process interruption can leave a handoff archive and current record at different stages.
- Next step: Inspect the session record and current revision before retrying completion.

## MEMORY-003 — External writers

- Status: open
- Impact: Editors and sync tools do not honor the CLI lock.
- Next step: Coordinate external edits and reread revisions before writing.
