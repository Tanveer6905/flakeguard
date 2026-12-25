# FlakeGuard — Stage 2: Plan

**2026-12-26 · One developer · One month**

This plan turns the [Stage 1 acceptance criteria](01-understand.md) into implementation decisions and test cases. All scores, fixtures, commands, and release gates below are planned targets. A high stability score describes a locator. A verified repair also needs evidence that the new element is the original target.

## 1. Repository and package layout

Use one repository, one root npm package, one lockfile, and strict TypeScript. Build the web app and CLI separately. Both import the same core source. The GitHub Action invokes the built CLI.

| Planned path | Responsibility |
| --- | --- |
| `src/core/` | Public contracts and pure operations for HTML parsing, selector evaluation, scoring, healing, output formatting, report normalization, triage, and gate decisions. |
| `src/web/` | Vite and React. Accept pasted text and local files, display reasons and diagnostics, and copy output. Deploy static assets only. |
| `src/cli/` | Node.js. Read arguments, files or stdin, invoke core operations, write text or JSON to stdout, diagnostics to stderr, and set the exit code. |
| `fixtures/` | Synthetic before/after HTML, selector lists, Playwright JSON, JUnit XML, malformed inputs, and reviewed expected results. No private reports or personal paths. |
| `tests/` | Vitest unit and integration suites, CLI exit checks, and Playwright browser journeys using the same fixtures. |
| `.github/workflows/` and `action.yml` | Repository CI and a reusable action that passes inputs to the CLI without duplicating policy. |

Core accepts values and returns serializable results. Use the same dependency-light, inert HTML and XML parsers in both runtimes. No browser globals, file access, network, clocks, randomness, or locale-sensitive sorting in core. No backend, database, API keys, or Python dependencies. Treat markup and report messages as untrusted text throughout.

## 2. Data contracts

All fields are required unless marked `?`. Arrays preserve the order defined below. A nullable value means the information is unavailable. Omitted optional inputs use the stated default. Validate at the core boundary before analysis.

| Contract | Fields and invariants |
| --- | --- |
| **SelectorAuditInput** | `html: string` is the original snapshot. `selector: Locator` is the query to audit. Supplying `updatedHtml?: string` also requests healing against that snapshot. Both supplied snapshots must contain markup. |
| **CandidateLocator** | `locator: Locator`, `score: integer` in 0–100, `matchCount: integer` ≥ 0, `factors: Factor[]`, `outputs: Outputs`. Includes the audited query even when its count is zero. Each factor records a rule, signed points, and explanation. |
| **DriftHealingResult** | `original: CandidateLocator`, `updatedMatchCount: integer` for the old query, `status: unchanged / healed / ambiguous / insufficient / invalid-original`, `candidates: Target[]`, `verified: CandidateLocator or null`. Only unchanged and healed results have a verified locator. |
| **FlakyReportInput** | `format: playwright-json / junit-xml` and `content: string`. One report per call. The caller supplies the format explicitly. |
| **TriageSummary** | `format` as above, `total: integer`, `counts: Record<Outcome, integer>`, `tests: TestRecord[]`, `runErrors: string[]`. Include zero buckets. The sum of counts equals both total and the number of records. |
| **GateConfig** | `minScore?: integer` in 0–100 inclusive, default 70. Reject unknown keys, fractions, and out-of-range values. Uniqueness is mandatory at every threshold. |

Supporting types

- **Locator** uses a `kind` of `css`, `xpath`, `testId`, `label`, or `placeholder` with a nonempty string `value`, or `role` with nonempty strings `role` and `name`. Never evaluate pasted JavaScript or Java.
- **Outputs** has `playwrightTs`, `seleniumJava`, and `css`. Each holds a copyable string or an explicit unsupported reason.
- **Target** contains `documentIndex: integer` (zero-based), `identityScore: integer` (0–100), `evidence: Factor[]`, and `locators: CandidateLocator[]`. Different locators for one node count as one identity. Only the confirmed winner gets copyable candidates.
- **TestRecord** contains an identity tuple, title, ordered attempts, outcome, and optional expected status. Each attempt retains its ordinal, source status, normalized state, duration in milliseconds or null, error messages, and cause hint with matched evidence.
- **Result** wraps each operation in success with a value and warnings, or failure with diagnostics and no value. Each diagnostic carries a stable code, message, input field, and one-based line and column when known. Input errors never become zero scores or empty summaries.

## 3. Deterministic selector audit and healing

### Evaluation scope

Parse HTML without executing scripts or fetching resources. Reject blank or unusable snapshots. Warn on recoverable markup errors. Evaluate only the supplied light DOM. Flag unsupported shadow traversal, frame documents, and content missing from the snapshot. Never claim a match inside an inaccessible root.

Support CSS tag, universal, ID, class, exact attribute equality, compound selectors, descendant and child combinators, and positive integer `:nth-child(n)`. Support XPath paths starting with `/` or `//`, tag or wildcard steps, exact attribute predicates, and positive numeric positions. Evaluate XPath positions within their step. Reject invalid syntax separately from unsupported constructs such as unions, functions, and selector lists.

For semantic comparisons, decode HTML entities once during parsing, collapse runs of whitespace including U+00A0 to one space, trim, and compare case-sensitively. Preserve parsed attribute values for literal CSS and XPath matching. Use explicit role first, then native button, link with href, textbox (textarea or text input), checkbox, and radio roles. Resolve a name from the first nonempty source in this order — `aria-labelledby` references in token order, `aria-label`, associated label, then descendant text for buttons and links. A label query targets the control linked by `for` or wrapping label. Ignore script and style text. Warn on unresolved references. This is a static subset of accessible-name computation.

### Stability score

Select exactly one base from the strongest signal used in the final selector step, even when nothing matches. An ancestor or unused attribute cannot increase it. Use the same bases for equivalent CSS and XPath predicates. Apply every applicable adjustment, then clamp the sum to 0–100 once. Record the base, adjustments, and any clamping in order.

| Final selector signal | Base points |
| --- | ---: |
| Exact `data-testid` or testId query | 90 |
| Role plus name query, or exact `role` and `aria-label` together | 85 |
| Associated label query | 80 |
| Exact `aria-label` alone | 75 |
| ID via `#id` or exact `id` | 70 |
| Stable attribute allowlist — exact `name`, `data-qa`, or `data-cy` | 65 |
| Placeholder query or exact `placeholder` | 60 |
| Exact `title` | 59 |
| Role alone | 45 |
| Class token or exact `class` | 35 |
| Tag, wildcard, or other attribute only | 20 |

| Adjustment, applied in this order | Points |
| --- | ---: |
| Dynamic value anywhere in an ID, class token, test ID, or allowlisted attribute | −30 once per selector |
| Absolute XPath beginning with a single slash | −5 once |
| Each numeric XPath position or CSS `:nth-child(n)` | −15 each |
| Each link between two selector steps, including descendant links | −2 each, maximum loss 10 |
| Actual distinct element count of one / zero / two or more | +10 / −40 / −30 respectively |

For the dynamic rule, split class lists on whitespace. Flag a value if it is a canonical hexadecimal UUID (8-4-4-4-12), or if a token delimited by the start, end, hyphen, or underscore is either six or more decimal digits or at least five hexadecimal characters containing both a digit and a letter A–F, case-insensitive. This catches `pay_a71cf` and leaves `pay_now` alone. Use the same rule to exclude unstable identity evidence. Blank attribute values earn no attribute base.

| Worked case | Calculation | Default gate |
| --- | --- | --- |
| Unique `[data-testid="pay"]` | 90 + 10 = 100 | Pass |
| Duplicate `[data-testid="pay"]` | 90 − 30 = 60 | Fail even if threshold is 60 |
| Unique placeholder / unique title | 60 + 10 = 70 / 59 + 10 = 69 | Pass / fail |
| Unique `.pay_a71cf` | 35 − 30 + 10 = 15 | Fail |
| Unique `/html/body/main/div[2]/button` | 20 − 5 − 15 − 8 + 10 = 2 | Fail |

**Gate policy.** Audit every supplied pair of selector and snapshot. Exit 0 only for a nonempty batch where every count is one and every score meets the inclusive minimum. Exit 1 for policy failures. Exit 2 for invalid input, unsupported syntax, empty batches, or execution errors, taking precedence over 1. Report each selector, count, score, threshold, and reasons. Suggested repairs never change the gate verdict. Report triage is informational and separate from this gate.

### Healing across snapshots

1. Evaluate the old locator in both snapshots. If the original count differs from one, return `invalid-original` without proposing a target. Even a unique match in the updated page must pass the identity checks.
2. Compare the original element with each updated element. Exclude conflicting known roles or conflicting nonempty, stable test IDs. Missing features contribute zero. Compare identifiers literally and human-facing strings with the normalization above.
3. Sum the evidence below once per row and cap at 100. Rank distinct elements by descending identity score, then document index for display. Require at least 55 points and a lead of at least 10 over the runner-up. A missing runner-up scores zero. Below 55 or no eligible element means `insufficient`. A qualifying score with a smaller lead means `ambiguous`. Neither result permits a verified repair.

| Equal, nonempty evidence | Identity points |
| --- | ---: |
| Stable test ID | 60 |
| Same role and name, or same associated label, counting this row once | 45 |
| Stable ID | 35 |
| Same stable attribute key and value from the allowlist, regardless of how many agree | 30 |
| Same placeholder | 20 |
| Same nearest ancestor with a stable test ID, compared by test ID value | 15 |
| Same tag | 10 |

4. For the winning element generate exact CSS queries for each available stable test ID, ID, allowlisted attribute, role plus aria-label, aria-label, placeholder, title, and stable class token, plus its tag. Also try each query under the nearest stable test-ID ancestor using a descendant link. Deduplicate by CSS string. Escape identifiers and attribute literals before evaluation. Retain only queries that select the winner alone. Sort by descending stability, then shortest string, then UTF-16 code unit order. A tie between strings for one node is safe to resolve this way.
5. If the original query still selects only the winner, return `unchanged` with that query. Otherwise return `healed` with the first retained query, or `insufficient` if none survives. For copyable output use the highest ranked verified CSS equivalent for the target, including on a single-snapshot audit. Wrap that CSS in Playwright TypeScript `page.locator` and Selenium Java `By.cssSelector`, escaping each host language separately. If no equivalent exists, mark the forms unsupported. Never offer an ambiguous selector as a verified copy.

**Checkout example.** A button loses its generated class after a wrapper is inserted. The same role and normalized name plus the button tag give 45 + 10 = 55. A single such button beats an unrelated button worth 10. A new unique `[data-testid="pay"]` can then serve as the repair, scoring 100 for stability. Two indistinguishable Pay now buttons score 55 each, so even a unique positional XPath cannot justify a repair.

## 4. Report parsing and triage

### Normalize one report at a time

Keep tests in source traversal order. Use structured identity tuples so punctuation in titles cannot merge records. Include the source occurrence index to distinguish repeated executions. Only attempts explicitly linked within one record contribute to its outcome. Never combine separate records by matching their names.

| Field | Playwright JSON | JUnit XML |
| --- | --- | --- |
| Traversal | Require a root object with a `suites` array. Visit each suite's `specs[].tests[]` then recurse into child suites. One test entry yields one record. | Accept `testsuite` or `testsuites`. Visit nested suites in document order. Each `testcase` yields one record. Ignore aggregate counters when counting cases. |
| Identity | File, suite title path, spec ID and title, project ID or project name, occurrence index. Retain `expectedStatus`. | Suite name path, file, classname, case name, occurrence index. Preserve any supplied project or browser context. |
| Attempts | Read `results[]` by ascending zero-based `retry`. A single result without an index is attempt zero. Missing, duplicate, or noncontiguous indices in a retry sequence make the order uncertain. Retain source order for inspection in that case. | A normal case has one attempt. A direct `failure` or `error` means fail, `skipped` means skip, and no outcome marker means pass. Multiple failure messages alone describe one failed attempt. Apply the retry extensions below before inferring a pass. |
| States | `passed` → pass, `failed` and `timedOut` → fail, `skipped` → skip, `interrupted` or unrecognized states → unknown. | Preserve failure versus error for diagnosis. Conflicting skip and failure markers or unsupported retry evidence yield unknown with a warning. |
| Details | Keep `duration` in ms and `errors[].message`, falling back to `error.message` or `error.value`. Surface root `errors[]` as run errors. | Convert `time` in seconds to nearest ms. Keep failure type, message, and text or stack trace. Exclude captured stdout and stderr. Assign time only to the attempt it describes. |

Use the [Playwright JSON reporter types](https://github.com/microsoft/playwright/blob/main/packages/playwright/types/testReporter.d.ts) for field names. Derive outcomes from attempts. Warn if aggregate status contradicts them. A declared expected failure that fails as expected belongs in `expectedFailure`. A pass against that expectation is `unresolved` with an unexpected-pass warning. Neither is evidence of a flaky recovery.

For [Maven Surefire retry elements](https://maven.apache.org/surefire/maven-surefire-plugin/examples/rerun-failing-tests.html), each `flakyFailure` or `flakyError` contributes a failed attempt in document order followed by **one** implied final pass for the case. A regular failure or error followed by `rerunFailure` or `rerunError` contributes the initial failure and one failure per rerun. Mixed retry conventions, orphan reruns, or conflicting final markers yield unknown. Repeated sibling test cases never imply retries.

### Assign one outcome per record

Apply the first matching rule. Preserve all attempts, including those that did not determine the outcome.

| Priority | Condition | Outcome |
| ---: | --- | --- |
| 1 | Missing attempts, unreliable order, contradictory evidence, or an unknown state | `unknown` with warning |
| 2 | Every attempt skipped | `skipped` |
| 3 | Expected failure with only actual `failed` results | `expectedFailure` |
| 4 | Other non-skipped result against a failure or skip expectation | `unresolved` with warning |
| 5 | Final attempt failed, including a lone failure or timeout | `unresolved` |
| 6 | Final attempt passed after at least one failure | `flaky` |
| 7 | Only passes | `passed` |
| 8 | Any other sequence, including failure then skip | `unknown` with warning |

A Playwright sequence of timeout then pass and a JUnit case with one Surefire flaky failure each contribute one flaky test and two attempts. A failure in Chromium and a pass in Firefox contribute two tests, one unresolved and one passed.

### Classify likely causes

For each failed attempt, join its error type and messages with spaces, lowercase, and match literal substrings in priority order. Return the first matching category and matched phrase. Use the last failed attempt for the test's primary hint, including after recovery. Successful and skipped attempts have no hint. These hints guide investigation and do not establish causation or change outcomes.

| Priority | Hint | Any matching evidence |
| ---: | --- | --- |
| 1 | `selector` | `strict mode violation`, `no such element`, `stale element`, `waiting for locator`, `element not found` |
| 2 | `network` | `econnreset`, `econnrefused`, `enotfound`, `net::err_` |
| 3 | `environment` | `browser has been closed`, `worker process exited`, `out of memory` |
| 4 | `assertion` | `assertionerror`, `assertion failed`, `expect(` |
| 5 | `timeout` | Native `timedOut` status, `timeout`, or `timed out` |
| 6 | `unknown` | No recognized evidence, including a missing message |

### Empty and malformed inputs

- Reject blank content as `EMPTY_INPUT`. Reject invalid JSON or XML as `PARSE_ERROR`. Disable external entity resolution and reject DTDs before XML expansion. Report the format and location when available.
- Reject wrong roots, invalid collection types, and missing required record structure as `INVALID_REPORT`. Require Playwright suite `specs` and spec `tests` arrays, a nonempty spec title, and a nonempty JUnit case name in their respective formats. Never silently drop malformed records. A Playwright test with missing or empty results produces `unknown` with a warning. A JUnit case without retry extensions represents one attempt. Missing or invalid durations become null.
- A valid empty suite such as `{"suites":[]}` or `<testsuite tests="0"/>` returns zero counts with a `NO_TESTS` warning. Display “No tests found” separately from pass. Always surface run errors, even without tests. A fatal parse or input error exits 2 in the CLI and clears stale results in the UI.

## 5. Milestones and acceptance gates

The schedule reserves four weeks for the remaining stages. Gates describe evidence required before advancing. Record commands, observed results, model and effort, decisions, and stage-specific commits or links in the [evidence pack](CODEX_EVIDENCE_PACK.md). Never count an unavailable check as passing.

**Standing gate from Stage 3 onward.** Establish the npm scripts in the first implementation slice. Every change must pass `npm run typecheck` with zero errors and `npm test` with zero failures and zero skipped tests or assertions. Keep commits small and scoped to one lifecycle stage.

| Stage and target | Work | Evidence required to advance |
| --- | --- | --- |
| **3. Build · Weeks 1–2** | Set up strict TypeScript, fixtures, and scripts. Build audit and gate first, then healing and output, then triage. Expose each through web and CLI adapters. | Standing gate passes. `npm run build` produces a static app and runnable Node CLI. One positive and one failure fixture per operation produce the expected results in both adapters with analysis offline. |
| **4. Test / Verify · Week 3** | Expand Vitest coverage and run `npx playwright test` against the production build. | All E2E cases pass. Run every fixture 10 times per adapter and compare structured results, including ordering, warnings, and counts. Cover the worked scores, 55-point identity and 10-point lead boundaries, ambiguous matches, malformed input, retry order, and CLI exits 0/1/2. Check all three output formats against the intended node, including quotes and non-breaking spaces. |
| **5. Review · Week 3** | Conduct Codex Code Review of core boundaries, scoring, parser safety, escaping, privacy, and gate behavior. | Log findings by severity with file references and disposition. Resolve every correctness, security, or release blocker and rerun affected checks. Record any deferred low-risk items. |
| **6. Debug / Harden · Week 4** | Reproduce a real defect with a minimal fixture, isolate the cause, fix it, and keep a regression test. | Capture the failing case before the fix and passing result after it. Rerun the standing gate, build, and E2E suite. If no defect is reproducible, document the attempted cases and observed results without inventing a fix. |
| **7. Ship / Deploy · Week 4** | Deploy only the static web build to Vercel. | Record the live URL and revision. Run Playwright against that URL for audit, repair, triage, and invalid input. Verify no analysis requests leave the page and repeat after loading with network access disabled. |
| **8. Automate · Week 4** | Add GitHub Actions checks for pushes and PRs, the reusable CLI action, and a project Codex skill for repeatable verification. | A clean runner installs locked dependencies, runs the standing gate, build, and Playwright. Compare Action and CLI results on passing, below-threshold, duplicate, and invalid fixtures. Show an intentional gate rejection in a controlled check, a green valid run, and the workflow links. |
