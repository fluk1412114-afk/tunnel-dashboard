---
name: test-driven-development
description: Use for feature and bug-fix work when a practical test can define the behavior, and whenever the user explicitly requests TDD, a failing test, or a regression test. Skip test-first only when the path is unclear, expensive, integration-heavy, or not meaningfully testable; explain the reason and verify by the best available method.
---

# Test-Driven Development

## When to use
Use test-first for behavior changes and bug fixes when a focused, practical test can express the expected behavior. Always use it when the user asks for TDD, a failing test, or a regression test, and when a bug has an obvious cheap local test target.

Do not force a unit-test shape onto work whose meaningful behavior can only be checked through expensive end-to-end infrastructure, hardware, external services, or exploratory UI work. In those cases, state why test-first is impractical and choose the strongest available verification.

## The Iron Law
For behavior that can be tested practically: write the failing test before implementation.

## Red-Green-Refactor
1. **RED — specify one behavior.** Write the smallest test that demonstrates the expected user-observable result. Prefer real code; mock only unavoidable external boundaries.
2. **Verify RED.** Run the focused test and confirm it fails for the intended reason. A syntax error, setup failure, or unrelated failure is not a valid RED result. If it passes, the test does not prove the change is missing.
3. **GREEN — minimal implementation.** Make the smallest change that satisfies the test. Do not bundle unrelated refactors or speculative options.
4. **Verify GREEN.** Re-run the focused test, then the relevant existing suite. Confirm the output and exit code rather than assuming success.
5. **REFACTOR.** Improve structure only while tests remain green. Do not add behavior during refactoring.
6. Repeat for the next behavior.

## Bug-fix workflow
- Reproduce the defect and capture its observable behavior.
- Add a regression test that fails before the fix.
- Verify the test fails for the correct reason.
- Fix the root cause with the smallest complete change.
- Verify the regression test and relevant suite pass.

If a regression test is impractical, document the limitation and use a deterministic reproduction or manual verification procedure with explicit evidence.

## Test quality
- Test externally observable behavior, not implementation details or mock call counts unless those are the contract.
- Keep each test focused on one behavior and name it clearly.
- Include boundary and failure cases proportionate to the risk.
- Avoid mocks that merely restate the implementation.
- Keep test helpers in test code, not production modules.

## Stop and reassess when
- The test passes before the implementation change.
- The test fails for an unrelated reason.
- The test requires extensive mocking because the design is too coupled.
- Multiple attempts fail because the premise may be wrong; return to systematic debugging rather than layering speculative fixes.

## Completion checklist
- [ ] The test describes the intended behavior.
- [ ] RED was observed for the intended reason.
- [ ] The implementation is the smallest change that makes it pass.
- [ ] The focused test and relevant regression suite pass.
- [ ] Any skipped test-first step has a concrete reason and an alternative verification record.
