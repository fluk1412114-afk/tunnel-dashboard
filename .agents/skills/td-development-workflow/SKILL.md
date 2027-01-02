---
name: td-development-workflow
description: Use for non-trivial Tunnel Dashboard development, bug fixes, refactors, migrations, and multi-step repository work. Establishes the project workflow, change boundaries, verification, and delivery evidence.
---

# TD Development Workflow

Use this as the project-level entry point for implementation work. Follow the repository's `AGENTS.md` and the TD source-audit skill; current source and tests are authoritative.

## 1. Establish scope before editing

- Inspect the working tree first. Preserve unrelated modified, deleted, and untracked files.
- Read the relevant project memory and documentation only when needed; do not replace source inspection with memory.
- Trace the actual call path, shared state, configuration, packaging, and affected tests. Use `td-source-audit` to select and map source files.
- Prefer the smallest complete change. Do not add compatibility layers, abstractions, or features without a demonstrated requirement.

## 2. Choose the correct implementation workflow

- For a bug or unexpected behavior, invoke `systematic-debugging`: reproduce, trace the first incorrect state, test a hypothesis, then fix the root cause.
- For a feature or behavior change, invoke `test-driven-development` when a meaningful, practical test can define the behavior. Keep tests focused on observable behavior.
- For multi-step work, invoke `writing-plans` before editing and `executing-plans` when carrying out an approved plan.
- For parallel work, use `dispatching-parallel-agents` or `subagent-driven-development` only when tasks are genuinely independent and the environment supports them.
- Request review with `requesting-code-review` when the change is substantial or near merge; use `receiving-code-review` to evaluate feedback technically.

## 3. Verify the real result

- Run the narrowest relevant tests first, then broader checks justified by the change.
- Verify the actual artifact or behavior, not merely that a command started or compilation succeeded.
- Inspect the final diff and working tree. Confirm no unrelated work was staged, overwritten, or removed.
- Report exact commands and outcomes. Distinguish passed, failed, skipped, and not-run checks. Never claim verification without evidence.

## 4. TD-specific constraints

- Preserve the shared Web Dashboard and Windows Desktop UI architecture.
- Respect the established design system and project security/data boundaries.
- Do not modify credentials, user runtime data, or unrelated Blood Runtime work unless the task explicitly requires it.
- Do not publish local-only Ponytail or Superpowers skills to GitHub.

## 5. Completion report

Summarize changed files and behavior, list verification evidence, state what was not checked, and identify remaining risks. Do not claim a phase or task is complete while required checks remain outstanding.
