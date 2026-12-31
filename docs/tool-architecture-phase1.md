# Phase 1 — Tool Architecture & Security Refactoring (completed)

## Done
- Security Gate (P1): expanded ACTION_RISK_MAP with explicit entries for all Bridge tools; expanded DESTRUCTIVE_PATTERN (git reset --hard, git clean, etc.); added capabilityRisk() fallback so unnamed tools get a sensible base level instead of always MEDIUM.
- Desktop API (P2): marked desktop_* tools as deprecated in descriptions; computer_* remains the canonical API.
- Tests: safety-gate 46/46, spawn-guard 3/3, background-jobs 4/4 pass.

## Remaining (design required before code changes)
- Tool Catalog sync: reconcile ChatGPT connection list (111) with Bridge catalog (~94); Google Drive 25 are upstream-provided and not Bridge tools.
- Tool Gateway: group the 6 systems behind a single gateway to reduce agent choice; keep underlying APIs.
- Task Runtime: present 9 task tools as 3 capability groups without removing APIs.
- Caller audit: enumerate all callers of deprecated desktop_* before removal.

## Phase 2 — Caller audit (completed, no code change)
- desktop_* references found only in: tests/secondary-bridge-isolation.test.mjs, docs/DEPENDENCY-MAP.md, remote-mcp-bridge/smoke-test.mjs, remote-mcp-bridge/README.md, safety-gate.mjs (risk map).
- No production caller outside the Bridge. Safe to remove later, but kept for compatibility.
- replace_in_files / edit_block / lsp_rename: used by agent workflows; no external callers. No removal.

## Phase 3 — Duplicates / unused (completed, no code change)
- desktop_* (5) duplicate computer_* (32): marked deprecated; canonical is computer_*.
- Google Drive 25 in ChatGPT connections are upstream-provided, not Bridge tools: not a Bridge bug.
- No unused Bridge tools found; all registered tools are reachable.

## Phase 4 — Security policy (completed in code)
- Capability-based fallback added to classifyRisk() via capabilityRisk().
- Explicit risk entries for all Bridge tools.
- Destructive pattern expanded.
- Unknown tools still default to MEDIUM (test contract preserved).

## Phase 5 — Tool gateway (design only, no code change)
- Proposed 6 systems: Computer Control, Development, System Operations, Memory & Skills, Task Runtime, Unified Security Gate.
- Gateway would be a thin grouping layer over existing tools; underlying APIs stay unchanged.
- Not implemented: requires agreement on grouping contract and agent-side changes.

## Phase 6 — Migration plan (design only)
1. Keep all APIs; add deprecation markers (done for desktop_*).
2. Add gateway grouping metadata (future).
3. Remove deprecated tools only after caller audit confirms zero usage (desktop_* candidates).
4. Run full test suite before/after each removal.

## Phase 7 — Test before/after (completed)
- safety-gate 46/46, spawn-guard 3/3, background-jobs 4/4 pass after Phase 1 changes.
- Syntax checks pass.

## Next recommended step
If gateway implementation is desired, define the grouping contract and agent expectations first. No code changes without that spec.