# Memory Maintenance

## Discovery model

- Use progressive discovery: list memory filenames first, then read only the entry point and topic documents relevant to the task.
- Read core.md as the top-level entry point. It should link to major project topics; topic documents may link to more specific memories.
- Use references in the form mem:topic, where topic maps to docs/ai-memory/topic.md. The current TD memory CLI and MCP tools use flat Markdown filenames; do not create nested memory paths unless the CLI is explicitly extended and tested.
- Keep index.md as the human-readable directory and core.md as the concise project map.
- The memory_index tool returns available filenames; memory_read returns document content and its revision; memory_search searches document text.

## Style

- Dense agent notes, not prose documentation. Prefer durable invariants and terse bullets.
- Avoid obvious context, long rationale and examples unless they prevent likely mistakes.
- Keep guidance generalizable and task-independent.

## Add/update threshold

- Add or update only stable, non-obvious project conventions and architecture knowledge that prevent repeated rediscovery.
- Do not add conversation transcripts, one-off task notes, volatile line-level details or generic language/framework knowledge.
- Verify current source/tests before changing a memory that may be stale. Source code and tests remain authoritative.

## Maintenance protocol

- Use the TD memory CLI or Bridge MCP tools; do not edit files behind the revision-aware write protocol during normal operation.
- Read the current document and revision before updating. Merge against the latest content if a revision conflict occurs.
- Preserve revision snapshots and change history created by the CLI.
- Updates to design-decisions.md require renewed user approval and an approval reference.
- Keep index.md links and core.md mem: references synchronized when adding or renaming topic files.
- Do not delete historical revisions or handoff session records as routine cleanup.