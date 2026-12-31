# TD Central Memory

Shared Markdown store for all agents working on Tunnel Dashboard (TD). This store is the source of project context. Source code remains authoritative for runtime behavior.

## Agent memory discovery

Use this directory as the TD-native progressive memory store. Start with core.md, then follow its mem: references only as needed. memory_index lists available documents; memory_read returns a document and its revision; memory_search searches their content. The local CLI and MCP tools use this same store and write protocol.

### Entry point and topics

- Core map (core.md) — repository/runtime map and security invariants; start here.
- Conventions (conventions.md) — implementation, architecture and safety rules.
- Tech stack (tech-stack.md) — supported runtimes, frameworks and build requirements.
- Suggested commands (suggested-commands.md) — Windows commands for startup, tests and builds.
- Task completion (task-completion.md) — validation and reporting requirements.
- Memory maintenance (memory-maintenance.md) — progressive discovery and criteria for durable memory updates.

The six topic documents are ordinary Markdown files in TD Central Memory, not Serena runtime state. Keep them concise and update them through the existing revision-aware memory CLI/MCP tools.

## Project overview

TD is a Windows-focused local dashboard for Tunnel management, local tool integration, usage and logs. The web UI is shared with the Windows desktop shell. See [architecture](architecture.md) for component relationships.

## Documents

- [Architecture](architecture.md)
- [Design decisions](design-decisions.md)
- [Change history](change-history.md)
- [Components](components.md)
- [Integrations](integrations.md)
- [Known issues](known-issues.md)
- [Current handoff](handoff/CURRENT.md)
- [Handoff history](handoff/HISTORY.md)
- [Session records](handoff/sessions/)

## Local tools

Run from the project root with Node.js 22:

```powershell
node scripts/td-memory.mjs memory_index
node scripts/td-memory.mjs memory_search --query "shared UI"
node scripts/td-memory.mjs memory_read --file architecture.md
node scripts/td-memory.mjs project_overview
node scripts/td-memory.mjs project_architecture
```

Use `--help` for write commands. Read the current revision before updating. Writes use a shared local lock and revision checks. All agents must use the same project directory and write protocol. Direct edits and external sync do not participate in locking.

## Format

Use UTF-8 Markdown, a single H1, and descriptive headings. Include dates in ISO 8601 format. Link related documents with relative paths. Record evidence and distinguish planned work from verified behavior.

Decision records include ID, date, status, decision and rationale. Changing an approved decision requires renewed user approval. Record the approval reference without private conversation content.

Handoffs include agent, date, completed work, remaining work and relevant files. Complete a handoff to archive it before starting another. Never erase prior session records.

## Change protocol

1. Read the relevant file and its revision.
2. Prepare the complete replacement as a UTF-8 file outside the memory store.
3. Use the write command with the revision. If it changed, reread and merge.
4. Record meaningful changes in change-history.md using the same revision protocol.

The lock coordinates cooperating processes on the same filesystem. After a crash, confirm no writer is active before manually removing a stale `.write-lock` directory. Multi-document operations are not a filesystem transaction. Inspect history and current handoff after interruption.
## Write commands

Read the revision first. Supply a complete UTF-8 Markdown replacement from a file outside the store.

```powershell
$current = node scripts/td-memory.mjs memory_read --file architecture.md | ConvertFrom-Json
node scripts/td-memory.mjs memory_update --file architecture.md --input C:\Temp\architecture.md --revision $current.revision
node scripts/td-memory.mjs memory_create --file example.md --input C:\Temp\example.md
```

Updating `design-decisions.md` also requires `--approval REFERENCE`. Obtain actual user approval first. The CLI records the reference and cannot verify the user's consent. Preserve superseded decisions and their rationale.

## Handoff commands

```powershell
$current = node scripts/td-memory.mjs handoff_read | ConvertFrom-Json
node scripts/td-memory.mjs handoff_complete --revision $current.revision
$completed = node scripts/td-memory.mjs handoff_read | ConvertFrom-Json
node scripts/td-memory.mjs handoff_write --input C:\Temp\handoff.json --revision $completed.revision
```

The input JSON contains `agent`, `date` (YYYY-MM-DD), and arrays of strings named `completed`, `remaining`, and `files`. Empty arrays are allowed. Complete the active handoff before writing the next one. Completion preserves a session record and links it from HISTORY.md.

## Verification

Run `node --test tests/td-memory.test.mjs` from the project root. The test uses a temporary copy of the store.
Updates preserve the previous Markdown in `revisions/` and link it from change history. Read a saved version with `memory_read --file revisions/<name>.md`. Revisions are excluded from normal search to avoid duplicate results.

## MCP tools

The existing TD Bridge exposes memory_index, memory_search, memory_read, memory_create, memory_update, handoff_read, handoff_write, handoff_complete, project_overview and project_architecture.

Read a document to obtain its revision before updating it. Pass Markdown as content for create and update. Handoff write accepts agent, date, completed, remaining, files and the current revision. Approved decisions require renewed user approval and its reference.

The Bridge uses the same project root and lock as the CLI. Restart the Bridge to load the new tool registrations.
