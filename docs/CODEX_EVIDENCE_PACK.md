# FlakeGuard — Codex Evidence Pack

## Project Overview
- **Live URL:** [https://flakeguard.vercel.app](https://flakeguard.vercel.app)
- **GitHub Repo:** https://github.com/Tanveer6905/flakeguard
- **Core Stack:** TypeScript, Node.js, Vite + React, Vitest, Playwright, GitHub Actions

## Model & Reasoning-Effort Log

| Stage | Date | Task Summary | Model & Reasoning Effort | Why This Level Was Chosen | Verified Output / Commit |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1. Understand | 2026-12-25 | Problem framing, user flows, edge cases, non-goals | GPT-6 (Codex) · High | Ambiguous matches and incomplete retry histories require careful criteria to prevent incorrect repairs and false flaky labels. | [docs/01-understand.md](01-understand.md) |
| 2. Plan | 2026-12-26 | Architecture, data contracts, scoring spec, milestones | GPT-6 (Codex) · High | Shared contracts, exact scoring weights, and retry rules require careful boundary checks to prevent false repairs and inconsistent web and CLI verdicts. | [docs/02-plan.md](02-plan.md) |
| 3. Build | 2026-12-26 | Slice 1 — [Core engine](../src/core/index.ts), [fixtures](../fixtures/), and [tests](../tests/core.test.ts) | GPT-6 (Codex) · Medium | Implement the agreed scoring, healing, gate, and report contracts and verify their boundaries with fixtures. | `npm run typecheck` passed with 0 errors. `npm test` passed 80/80 tests in 1 file with 0 failures, 0 skipped, and 0 todo. `npm run build` passed for the core. |
| 3. Build | 2026-12-26 | Slice 2 — [CLI and gate runner](../src/cli/index.ts) and [integration tests](../tests/cli.test.ts) | GPT-6 (Codex) · Medium | Adapt the existing core to Node file and stdin inputs and verify output streams and exit codes in separate processes. | `npm run typecheck` passed with 0 errors. `npm test` passed 107/107 tests across 2 files, including 27 CLI tests, with 0 failures, 0 skipped, and 0 todo. `npm run build` passed. |
| 3. Build | 2026-12-26 | Slice 3 — [Static React web app](../src/web/main.tsx), four presets and [Vite build](../vite.config.ts) | GPT-6 (Codex) · Medium | Wire both workspaces to the existing core, present verified results and diagnostics, and isolate the browser build from the CLI. | `npm run typecheck` passed with 0 errors. `npm test` passed 107/107 tests in 2 files with 0 skipped. `npm run build` produced both targets. `npm run dev` started successfully. |
| 4. Test / Verify | 2026-12-26 | [Boundary tests](../tests/core.test.ts) and [Chromium E2E](../e2e/flakeguard.spec.ts) against the production preview | GPT-6 (Codex) · Medium | Translate the planned acceptance cases into repeatable browser and unit tests and compare browser results with CLI output. | Vitest 113/113 passed (86 core, 27 CLI). Playwright Chromium 16/16 passed. Total 129/129 with 0 failures and 0 skipped. Typecheck and build passed. |
| 5. Review | 2026-12-26 | [Adversarial review and fixes](05-review.md) across core, CLI and web | GPT-6 (Codex) · High | Stepped up from Medium to trace untrusted input through parsing and rendering, challenge gate and healing decisions, and verify asynchronous browser behavior. | Fixed 14 findings (4 High, 8 Medium, 2 Low), 0 deferred. Typecheck and build passed. Vitest 126/126 and Playwright Chromium 23/23 passed, 149/149 total with 0 failures and 0 skipped. |
| 6. Debug / Harden | 2026-12-26 | [Stress probes, D01–D05 fixes, React error boundary and timings](06-debug-harden.md) | GPT-6 (Codex) · High | Trace failures across parsing, browser matching and React lifecycle events, then check deterministic results as inputs grow. | Typecheck and build passed. Vitest 138/138 and Chromium 28/28 passed. |
| 7. Ship / Deploy | 2026-12-26 | Vercel deployment at [https://flakeguard.vercel.app](https://flakeguard.vercel.app) | Not recorded | Deployment details supplied by the project owner. | Stage 8 reachability check returned HTTP 200 and the title “FlakeGuard · Selector Auditor”. Browser suite results below cover the local production preview. |
| 8. Automate | 2026-12-27 | [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) and [`.codex/skills/flakeguard-check/SKILL.md`](../.codex/skills/flakeguard-check/SKILL.md) | GPT-6 (Codex) · Medium | Wire existing checks into CI, capture browser failures and verify repeatable CLI examples without changing scoring policy. | Local typecheck and build passed. Vitest 138/138 and Chromium 28/28 passed with 0 skipped. CI mode generated the HTML report. Hosted [workflow runs](https://github.com/Tanveer6905/flakeguard/actions/workflows/ci.yml) remain unverified. |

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

## Stage 3 — Slice 3 verification

| Check | Observed result |
| --- | --- |
| `npm run typecheck` | Both strict TypeScript checks passed. The web configuration uses browser and Vite types. |
| `npm test` | The existing 80 core and 27 CLI tests passed. Browser checks below were manual. |
| `npm run build` | TypeScript emitted `dist/cli/index.js` and `dist/core/`. Vite emitted `dist/web/index.html` with relative asset paths, bundled fonts, CSS, an icon and one JavaScript chunk. |
| Production bundle inspection | Inspected the Vite output graph and emitted JavaScript. The browser chunk included the core and no CLI modules, Node built-ins or browser-external stubs. |
| `node dist/cli/index.js gate --html fixtures/checkout.after.html --kind testId --selector pay` | After the web build the CLI exited 0 with one match at 100/100. |
| `npm run dev -- --host 127.0.0.1` | Vite started on port 5173 and served both workspaces. Checked the auditor at 390 px and 1366 px widths. |

The selector drift preset scored 43/100 and returned a unique place-order test ID. The hash and whitespace preset scored 15/100 and recovered the pay button. Checked the score breakdown, XPath input and Playwright copy feedback.

Both report presets displayed cause groups and attempt histories. Loading the JUnit fixture from a file selected XML and yielded one passed, one flaky, one unresolved and one skipped test. Blank input, malformed JSON and malformed XML cleared previous results and displayed inline diagnostics.

## Stage 4 — Test / Verify

| Command | Verified result |
| --- | --- |
| `npm run typecheck` | Both TypeScript checks passed with 0 errors, including the E2E suite and runner configurations. |
| `npm test` | Vitest passed 113 tests across 2 files with 0 failures, 0 skipped and 0 todo. [Vitest configuration](../vitest.config.ts) excludes the Playwright folder. |
| `npm run build` | Both the Node CLI and static site built successfully. |
| `npm run test:e2e` | [Playwright configuration](../playwright.config.ts) built a fresh production preview on port 4173. All 16 Chromium tests passed with 0 skipped, 0 browser console errors and 0 uncaught page errors. |

The browser suite checked all four presets, clipboard text for Playwright, Selenium Java and CSS, and the intended element using the shared CSS in Chromium. It covered quoted values, non-breaking spaces, ambiguous matches, malformed input and recovery. Selenium Java was checked as generated text, without a Java runtime.

After page load, the browser ran offline for 10 runs per fixture scenario against 10 CLI runs each. Both checkout and profile snapshot pairs agreed on scores, match counts, warnings and ranked replacements. Playwright JSON and JUnit XML agreed on summary counts, warnings, record order, outcomes and attempt order.

Boundary tests reproduced a leading UTF-8 BOM failure in pasted Playwright JSON. The shared JSON and HTML parsers now handle the leading marker and the XML parser already accepts it. Tests also cover CRLF, entity decoding and the identity score and lead boundaries. JSON diagnostics omit an unknown error location instead of guessing the end of the file.

## Stage 8 — Automation verification

The four local gates exited 0 on Windows x64 with Node v26.15.0. Running `npm run test:e2e` with `CI=true` created `playwright-report/index.html`. The workflow targets Ubuntu and Node 22. It uploads the report and available traces only when a step fails. The hosted runner and artifact upload were not exercised locally.

The skill’s checkout audit scored the old selector 15/100 and verified `[data-testid="pay"]`. Each triage fixture returned one flaky test. The CLI gate passed the unique test ID at 100/100 with exit 0, rejected the low-scoring class and duplicate buttons with exit 1, and returned exit 2 for invalid CSS.
