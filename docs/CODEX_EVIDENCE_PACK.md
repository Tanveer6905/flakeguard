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
| 4. Test / Verify | | Unit, boundary, and Playwright E2E tests | | | |
| 5. Review | | Codex Code Review findings & fixes | | | |
| 6. Debug / Harden | | Real bug reproduction, root-cause fix, hardening | | | |
| 7. Ship / Deploy | | Vercel live deploy + post-deploy E2E verification | | | |
| 8. Automate | | GitHub Actions CI + reusable project Codex skill | | | |

## Stage 3 — Slice 1 verification

The compiled core returned identical serialized results across 10 runs each for checkout drift, profile drift, Playwright JSON, and JUnit XML. The checkout repair selected `[data-testid="pay"]` and the profile repair selected `#new`. Each report contained one recovered test and one unresolved failure.

Strict TypeScript checks cover the project source and tests. The initial build reported four generic constraint errors in the published `saxes` declarations. The [TypeScript configuration](../tsconfig.json) uses `skipLibCheck` to skip declaration-file checking. This slice covers the core only. Web, CLI, Action, and browser verification remain for later work.
