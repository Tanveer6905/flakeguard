# FlakeGuard — Codex Evidence Pack

## Project Overview
- **Live URL:** (add in Stage 7)
- **GitHub Repo:** https://github.com/Tanveer6905/flakeguard
- **Core Stack:** TypeScript, Node.js, Vite + React, Vitest, Playwright, GitHub Actions

## Model & Reasoning-Effort Log

| Stage | Date | Task Summary | Model & Reasoning Effort | Why This Level Was Chosen | Verified Output / Commit |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1. Understand | 2026-12-25 | Problem framing, user flows, edge cases, non-goals | GPT-6 (Codex) · High | Ambiguous matches and incomplete retry histories require careful criteria to prevent incorrect repairs and false flaky labels. | [docs/01-understand.md](01-understand.md) |
| 2. Plan | 2026-12-26 | Architecture, data contracts, scoring spec, milestones | GPT-6 (Codex) · High | Shared contracts, exact scoring weights, and retry rules require careful boundary checks to prevent false repairs and inconsistent web and CLI verdicts. | [docs/02-plan.md](02-plan.md) |
| 3. Build | 2026-12-26 | Slice 1 — [Core engine](../src/core/index.ts), [fixtures](../fixtures/), and [tests](../tests/core.test.ts) | GPT-6 (Codex) · Medium | Implement the agreed scoring, healing, gate, and report contracts and verify their boundaries with fixtures. | `npm run typecheck` passed with 0 errors. `npm test` passed 80/80 tests in 1 file with 0 failures, 0 skipped, and 0 todo. `npm run build` passed for the core. |
| 3. Build | 2026-12-26 | Slice 2 — [CLI and gate runner](../src/cli/index.ts) and [integration tests](../tests/cli.test.ts) | GPT-6 (Codex) · Medium | Adapt the existing core to Node file and stdin inputs and verify output streams and exit codes in separate processes. | `npm run typecheck` passed with 0 errors. `npm test` passed 107/107 tests across 2 files, including 27 CLI tests, with 0 failures, 0 skipped, and 0 todo. `npm run build` passed. |
| 4. Test / Verify | | Unit, boundary, and Playwright E2E tests | | | |
| 5. Review | | Codex Code Review findings & fixes | | | |
| 6. Debug / Harden | | Real bug reproduction, root-cause fix, hardening | | | |
| 7. Ship / Deploy | | Vercel live deploy + post-deploy E2E verification | | | |
| 8. Automate | | GitHub Actions CI + reusable project Codex skill | | | |

## Stage 3 — Slice 1 verification

The compiled core returned identical serialized results across 10 runs each for checkout drift, profile drift, Playwright JSON, and JUnit XML. The checkout repair selected `[data-testid="pay"]` and the profile repair selected `#new`. Each report contained one recovered test and one unresolved failure.

Strict TypeScript checks cover the project source and tests. The initial build reported four generic constraint errors in the published `saxes` declarations. The [TypeScript configuration](../tsconfig.json) uses `skipLibCheck` to skip declaration-file checking. This slice covers the core only. Web, CLI, Action, and browser verification remain for later work.

## Stage 3 — Slice 2 verification

The npm script and the `flakeguard` bin invoke the compiled CLI. Integration tests also covered stdin, duplicate and missing matches, invalid reports, and mixed gate batches where input errors take precedence.

| Command | Observed result |
| --- | --- |
| `npm run --silent cli -- audit --html fixtures/checkout.before.html --selector .pay_a71cf --updated-html fixtures/checkout.after.html` | Exit 0. Original score 15/100. Verified `[data-testid="pay"]` at 100/100. |
| `npm run --silent cli -- triage --format playwright-json --report fixtures/playwright.json --json` | Exit 0. Parsed JSON contained one flaky, one unresolved, and one skipped test. |
| `node dist/cli/index.js triage --format junit-xml --report fixtures/junit.xml` | Exit 0. Four records, one each passed, skipped, flaky, and unresolved. |
| `npm exec --offline --cache .npm-cache -- flakeguard gate --html fixtures/checkout.after.html --kind testId --selector pay --min-score 70` | Exit 0. One match at 100/100. |
| `node dist/cli/index.js gate --html fixtures/checkout.before.html --selector .pay_a71cf` | Exit 1. One match at 15/100, below 70. |
| `node dist/cli/index.js gate --html fixtures/checkout.before.html --selector '['` | Exit 2. The CLI reported `INVALID_SELECTOR` for input 0. |
