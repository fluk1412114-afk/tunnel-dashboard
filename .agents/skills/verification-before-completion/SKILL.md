---
name: verification-before-completion
description: Use before claiming work is complete, fixed, or passing, and before committing or creating a PR. Requires fresh evidence from the real artifact and explicit reporting of checks not run.
---

# Verification Before Completion

## Iron Law
NO COMPLETION CLAIMS WITHOUT FRESH VERIFICATION EVIDENCE.

Before claiming a task or requirement is complete:
1. **Identify** the exact behavior or artifact that the claim concerns.
2. **Choose** a command or direct observation that proves that behavior.
3. **Run** the complete relevant check against the current working tree.
4. **Read** the full output and exit code; distinguish test failures from setup or environment failures.
5. **Inspect the real artifact.** Run the feature, read the actual value, inspect the resulting diff, or exercise the user-facing path. File timestamps, cached output, compilation alone, and agent self-reports are not proof of runtime behavior.
6. **Report** what passed, failed, was skipped, and was not checked. Narrow or qualify claims when evidence is incomplete.

## Evidence by claim
| Claim | Minimum evidence |
|---|---|
| Tests pass | Relevant test command completed with zero failures |
| Build succeeds | Actual build command completed successfully |
| Bug fixed | Original symptom reproduced by a regression test or deterministic check, then verified resolved |
| Feature works | Actual feature or user-facing behavior exercised |
| Requirements met | Each requirement checked against implementation and evidence |
| Change is safe to commit | Final diff and working tree inspected; relevant checks completed |

## Deterministic verification
Prefer repeatable scripts and commands over one-time impressions. When a check is likely to be reused, make it easy to rerun and keep its output available to the reviewer. Verify the actual output rather than a proxy.

If a check fails, first confirm that the observation method is valid, then investigate the system. Do not hide failures by changing the test, suppressing output, or reporting only the successful subset.

## Before delivery
- Re-read the task and approved plan.
- Inspect the complete diff and working-tree status.
- Confirm unrelated user changes were not staged, overwritten, or removed.
- Run the relevant test/build/runtime checks.
- State exact commands and results. List all skipped or unavailable checks and residual risks.

Never infer success from confidence, a previous run, a partial check, or another agent's report.
