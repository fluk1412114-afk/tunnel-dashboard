# Agent Skills Catalog

> Current inventory of project-local skills. The Tunnel Dashboard Bridge discovers immediate skill folders under `.agents/skills/` and `skills/`.

## Summary

- Discoverable skills: **59**
- Primary project skills: **38** (30 publishable + 8 local-only)
- Optional / specialist skills: **21**
- Nested reference guides not independently discovered: **3**
- Ponytail and Superpowers are local-only and excluded from GitHub.

## Discoverable skills

| Skill | Location | Class | Purpose |
|---|---|---|---|
| `benchmark-checklist` | `.agents/skills/benchmark-checklist/SKILL.md` | Core | Vet a perf measurement (limiter, tuning, limits, errors, repeatability, relevance, and whether the work happened) before you report or act on it. U... |
| `blast-radius` | `.agents/skills/blast-radius/SKILL.md` | Core | Find what a change could break somewhere else before it ships, beyond the diff, and prove the one fact it's safe because of by running real code in... |
| `brainstorming` | `.agents/skills/brainstorming/SKILL.md` | Core | You MUST use this before any creative work - creating features, building components, adding functionality, modifying behavior, or planning anything... |
| `create-formal-verification-skill` | `.agents/skills/create-formal-verification-skill/SKILL.md` | Core | Generate a project-local skill that formally verifies the code where a bug costs the most and tests reach the least, in any language, with whicheve... |
| `create-verification-skill` | `.agents/skills/create-verification-skill/SKILL.md` | Core | Generate a project-local verification skill that drives your app the way a user does — any language, framework, or platform. Use for /create-verifi... |
| `diagnosing-superpowers` | `.agents/skills/diagnosing-superpowers/SKILL.md` | Local-only | Use when a superpowers session went wrong and your human partner wants to know why — repeated work, ignored plans, stumbles, poor results, a skill ... |
| `dispatching-parallel-agents` | `.agents/skills/dispatching-parallel-agents/SKILL.md` | Core | Use when facing 2+ independent tasks that can be worked on without shared state or sequential dependencies |
| `executing-plans` | `.agents/skills/executing-plans/SKILL.md` | Core | Use when executing an implementation plan in the current session as the implementer yourself — your human partner chose inline execution, or no sub... |
| `finishing-a-development-branch` | `.agents/skills/finishing-a-development-branch/SKILL.md` | Core | Use when implementation is complete, all tests pass, and you need to decide how to integrate the work |
| `how` | `.agents/skills/how/SKILL.md` | Core | Use for \"how does X work\", code walkthroughs before changing something, and placement / ownership / layering questions (\"where should this live\... |
| `maintain-formal-verification-skill` | `.agents/skills/maintain-formal-verification-skill/SKILL.md` | Core | Bring a project's formal verification back in line with the code after the code changes: find the commits that touched verified code, update the mo... |
| `maintain-verification-skill` | `.agents/skills/maintain-verification-skill/SKILL.md` | Core | Periodic pass that keeps a project's verification skill and feature map honest: parallel source readers per feature, one live session driving every... |
| `ponytail` | `.agents/skills/ponytail/SKILL.md` | Local-only | > |
| `ponytail-audit` | `.agents/skills/ponytail-audit/SKILL.md` | Local-only | > |
| `ponytail-debt` | `.agents/skills/ponytail-debt/SKILL.md` | Local-only | > |
| `ponytail-gain` | `.agents/skills/ponytail-gain/SKILL.md` | Local-only | > |
| `ponytail-help` | `.agents/skills/ponytail-help/SKILL.md` | Local-only | > |
| `ponytail-review` | `.agents/skills/ponytail-review/SKILL.md` | Local-only | > |
| `recall` | `.agents/skills/recall/SKILL.md` | Core | Reconstruct your recent working context from your own chat history, live state, and the shared record (user reports, prior fixes, incidents), then ... |
| `receiving-code-review` | `.agents/skills/receiving-code-review/SKILL.md` | Core | Use when receiving code review feedback, before implementing suggestions, especially if feedback seems unclear or technically questionable - requir... |
| `requesting-code-review` | `.agents/skills/requesting-code-review/SKILL.md` | Core | Use when completing tasks, implementing major features, or before merging to verify work meets requirements |
| `show-me-your-work` | `.agents/skills/show-me-your-work/SKILL.md` | Core | Keep a reviewable decision trail for long-running or unattended work: a TSV log with one row per decision (what, why, evidence, result). Local by d... |
| `subagent-driven-development` | `.agents/skills/subagent-driven-development/SKILL.md` | Core | Use when executing implementation plans with independent tasks in the current session |
| `systematic-debugging` | `.agents/skills/systematic-debugging/SKILL.md` | Core | Use when encountering any bug, test failure, or unexpected behavior, before proposing fixes |
| `td-development-workflow` | `.agents/skills/td-development-workflow/SKILL.md` | TD-specific | Use for non-trivial Tunnel Dashboard development, bug fixes, refactors, migrations, and multi-step repository work. Establishes the project workflo... |
| `td-engineering-principles` | `.agents/skills/td-engineering-principles/SKILL.md` | TD-specific | Use as a compact engineering decision reference for architecture, code changes, tests, concurrency, migrations, measurement, and maintainability in... |
| `td-source-audit` | `.agents/skills/td-source-audit/SKILL.md` | TD-specific | ตรวจสอบและเลือก Source Code ของ Tunnel Dashboard (TD) ตามโครงสร้างปัจจุบัน ไล่ dependency/data flow จากหลักฐานจริง และแยก source ออกจาก generated a... |
| `teach` | `.agents/skills/teach/SKILL.md` | Core | Explain a body of work plainly so a person actually understands it. Runs the `how` and `why` skills and weaves what they find into one clear explan... |
| `technical-writing` | `.agents/skills/technical-writing/SKILL.md` | Core | Layered technical-writing standard: Diátaxis structure, Google developer style sentences, STE instruction rules, Global English syntax. Use for /te... |
| `test-driven-development` | `.agents/skills/test-driven-development/SKILL.md` | Core | Use for feature and bug-fix work when a practical test can define the behavior, and whenever the user explicitly requests TDD, a failing test, or a... |
| `typescript-best-practices` | `.agents/skills/typescript-best-practices/SKILL.md` | Core | TypeScript best practices. Use when reading or editing any .ts or .tsx file. |
| `unslop` | `.agents/skills/unslop/SKILL.md` | Core | Cut AI tells from any writing. |
| `using-git-worktrees` | `.agents/skills/using-git-worktrees/SKILL.md` | Core | Use when starting feature work that needs isolation from current workspace or before executing implementation plans - ensures an isolated workspace... |
| `using-superpowers` | `.agents/skills/using-superpowers/SKILL.md` | Local-only | Use when starting any conversation - establishes how to find and use skills, requiring skill invocation before ANY response including clarifying qu... |
| `verification-before-completion` | `.agents/skills/verification-before-completion/SKILL.md` | Core | Use before claiming work is complete, fixed, or passing, and before committing or creating a PR. Requires fresh evidence from the real artifact and... |
| `why` | `.agents/skills/why/SKILL.md` | Core | Use for 'why does X work this way', 'why we picked Y', design rationale, regressions, postmortems, or data-backed thresholds. Returns a cited read ... |
| `writing-plans` | `.agents/skills/writing-plans/SKILL.md` | Core | Use when you have a spec or requirements for a multi-step task, before touching code |
| `writing-skills` | `.agents/skills/writing-skills/SKILL.md` | Core | Use when creating new skills, editing existing skills, or verifying skills work before deployment |
| `architect` | `skills/architect/SKILL.md` | Optional | Sketch types, signatures, and module structure before code, then stay in the loop while implementation fills in. Use for /architect, 'architect thi... |
| `arena` | `skills/arena/SKILL.md` | Optional | Spawn N parallel candidates at the same task, pick a base, graft the strongest parts of the losers into it. Use for /arena, 'arena this', 'throw it... |
| `automate-me` | `skills/automate-me/SKILL.md` | Optional | Use for \"automate me\", \"create/update/refresh my -mode skill\", \"turn/capture my preferences or working style into a skill\", or wanting agents... |
| `bro` | `skills/bro/SKILL.md` | Optional | Restate the last message in plain human language, with no jargon. |
| `correct` | `skills/correct/SKILL.md` | Optional | Find the mistakes agents keep repeating in this repo and make each one impossible. Try architecture first, then types, then a lint whose error name... |
| `figure-it-out` | `skills/figure-it-out/SKILL.md` | Optional | Design an auditable playbook when no narrower one fits: a large migration, an ambitious multi-part change, or work a human reviews after stepping a... |
| `interrogate` | `skills/interrogate/SKILL.md` | Optional | Use for \"interrogate\", \"adversarial review\", \"multi-model review\", \"challenge this\", \"stress test this code\", \"find blind spots\", or \"... |
| `in-your-own-words` | `skills/in-your-own-words/SKILL.md` | Optional | Restate in your own words what you think the user's goals are and what problem they're trying to solve. Use for /in-your-own-words. |
| `ketchup` | `skills/ketchup/SKILL.md` | Optional | Catch the user up on what changed in this chat since their last message, in plain words and small visuals. List every item waiting on them with wha... |
| `ketchup-video` | `skills/ketchup-video/SKILL.md` | Optional | Catch the user up like /ketchup, with a short subtitled video of slides for what happened and the waiting calls as text under it. Use for /ketchup-... |
| `make-bot-ui` | `skills/make-bot-ui/SKILL.md` | Optional | Use when building a custom UI that wakes a Grok Bot over a webhook, requires a webhook sender key, or is exposed on Tailscale. |
| `no-comments` | `skills/no-comments/SKILL.md` | Optional | Spawn Comment Sicko, fix accepted findings, and offer encodings for claimed constraints. |
| `no-prose` | `skills/no-prose/SKILL.md` | Optional | Audit unstructured agent-facing prose, replace enforceable rules with code, types, lints, and tests, and prune remaining text by blinded ablation. ... |
| `poteto-help` | `skills/poteto-help/SKILL.md` | Optional | Guides users through pstack setup, /poteto-mode, and picking the skill, playbook, or principle for a task. Type /poteto-help with a question. |
| `poteto-mode` | `skills/poteto-mode/SKILL.md` | Optional | poteto's agent style for concise, detailed responses, deliberate subagents, unslopped prose, simple code, and verified work. Use for poteto, /potet... |
| `reflect` | `skills/reflect/SKILL.md` | Optional | Mine the active transcript for durable learnings and route each to a concrete edit on an existing skill. Use when the user says reflect. |
| `reframe` | `skills/reframe/SKILL.md` | Optional | Teach the expert words for what the operator is building, borrow words from neighboring fields that solved the same problem, then rewrite their des... |
| `setup-pstack` | `skills/setup-pstack/SKILL.md` | Optional | Configure which models pstack uses per role and at what reasoning budget. Detects your available models and writes an always-applied rule that over... |
| `sharpen` | `skills/sharpen/SKILL.md` | Optional | Make a task deeper, not bigger, then rewrite the prompt. Use for /sharpen. |
| `statechart` | `skills/statechart/SKILL.md` | Optional | Check a TLA+ model with TLC or a Lean 4 proof and draw it as Mermaid. Report shortest bug paths for TLA+, and plain-English lemma graphs, proof tre... |
| `swarm` | `skills/swarm/SKILL.md` | Optional | Fan out N parallel workers, drain them, and return one report. Use for /swarm, 'swarm this', or parallel coverage, races, gauntlets, and exploration. |

## Consolidation decisions

- `tdd` was merged into `test-driven-development`; the canonical skill retains practical trigger conditions and the RED/GREEN/REFACTOR workflow.
- `principle-prove-it-works` was merged into `verification-before-completion`, including real-artifact inspection and repeatable evidence.
- `principle-fix-root-causes` was merged into `systematic-debugging`, including legitimate-state checks and pattern-wide root-cause fixes.
- The remaining 22 `principle-*` skills were consolidated into `td-engineering-principles`.
- Twenty-one specialist workflows now live under `skills/`, the supported secondary Bridge discovery root.
- `requesting-code-review` and `receiving-code-review` remain separate because they cover different stages.
- `writing-plans` and `executing-plans` remain separate because planning and execution are different stages.

## Nested reference guides

The following guides remain nested inside the Benny automation bundle and are not independently discovered (the Bridge scans one directory deep):
- `.agents\skills\automations\benny\skills\reproduce-and-fix-issues\SKILL.md`
- `.agents\skills\automations\benny\skills\setup-benny\SKILL.md`
- `.agents\skills\automations\benny\skills\triage-issue-reports\SKILL.md`

## Discovery contract

The Bridge checks `.agents/skills/<name>/SKILL.md`, `skills/<name>/SKILL.md`, bundled Bridge skills, then user-level skills. Earlier roots take precedence when names collide.

## GitHub policy

- Ponytail and Superpowers skills are local-only and ignored by Git.
- Primary TD skills and optional skills remain publishable unless another ignore rule applies.
- Blood Runtime source and tests were not modified by this skill cleanup.