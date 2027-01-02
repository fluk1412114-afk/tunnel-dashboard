---
name: td-engineering-principles
description: Use as a compact engineering decision reference for architecture, code changes, tests, concurrency, migrations, measurement, and maintainability in Tunnel Dashboard.
---

# TD Engineering Principles

Use these principles when the described decision arises. They guide judgment; they do not replace project requirements, source inspection, tests, or the focused workflows.

## Design and domain
- **Foundational thinking:** Choose core types, data structures, and ownership before writing logic. Ask what concurrent actors share and make downstream behavior obvious from the model.
- **Model the domain:** For stateful or branch-heavy code, represent real domain states explicitly instead of repeating assumptions across files.
- **Type-system discipline:** Make illegal states unrepresentable, use semantic types for meaningful primitives, parse external data at boundaries, exhaust variants, and derive types from authoritative schemas.
- **Boundary discipline:** Put validation and error handling at trust boundaries such as CLI, configuration, network, and external APIs. Keep internal business logic simple and typed.
- **Redesign from first principles:** When a new requirement strains the current design, revisit the underlying model instead of adding layers that preserve a broken premise.
- **Exhaust the design space:** For novel UI or architecture decisions without a clear precedent, compare two or three small alternatives before committing to one.
- **Experience first:** When product and UX tradeoffs arise, prioritize a coherent, polished user outcome over implementation convenience; reduce scope rather than shipping rough breadth.

## Change size and maintainability
- **Laziness protocol:** Prefer the smallest complete change. Remove unnecessary abstractions, wrappers, configuration, and compatibility code.
- **Subtract before adding:** Remove dead code, redundant validators, and stale references before extending a system.
- **Minimize reader load:** Reduce layers between a question and its answer, hidden mutable state, and one-caller wrappers.
- **Build the lever:** For repeated or non-trivial work, build a rerunnable script, codemod, generator, or check instead of repeating fragile manual steps.
- **Encode lessons in structure:** When an instruction or correction recurs, prefer a lint, type, test, runtime check, or script over another paragraph of prose.
- **Migrate callers, then delete legacy APIs:** When replacing an internal API, migrate its callers and remove the obsolete API in the same controlled change rather than adding a permanent compatibility layer.
- **Outcome-oriented execution:** For planned rewrites and migrations, converge on the approved target architecture; avoid throwaway intermediate compatibility code.

## Reliability, concurrency, and verification
- **Attack the premise:** If multiple fixes based on the same assumption fail, write down and test that assumption before trying another implementation.
- **Make operations idempotent:** Commands, lifecycle steps, and processing loops should converge to the same end state across retries, crashes, and partial prior runs.
- **Separate before serializing shared state:** Remove shared writes where possible; serialize only when a single shared writer is a real invariant.
- **Sequence verifiable units:** Break migrations and multi-step changes into small units, verify each before proceeding, and order delivery so reviewers can follow the evidence.
- **Test behavior, not implementation:** Tests should fail when user-observable behavior breaks and remain valid when internal structure changes.
- **Explain the number:** Before trusting a benchmark, latency, throughput, or evaluation result, identify its limiter and rule out that it measured something other than the intended work.
- **Guard the context window:** Route bulky exploration to bounded reports or independent workers; keep the main working context focused on decisions and evidence.

## Collaboration and reversible work
- **Do not block on the human for reversible work:** Make safe, reversible progress within the approved scope. Ask before irreversible, destructive, security-sensitive, or scope-expanding decisions.

These principles complement `systematic-debugging`, `test-driven-development`, and `verification-before-completion`; those skills remain the procedural sources of truth for their respective workflows.
