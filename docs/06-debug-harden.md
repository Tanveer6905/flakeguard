# Stage 6 — Debug / Harden

2026-12-26 · GPT-6 (Codex) · High · Starting revision `c1c090a`

The first targeted Vitest run failed 6 of 41 cases. The first targeted Chromium run failed 2 of 4. These failures identified five gaps, with some reproduced in more than one adapter. The fixes preserve the Stage 2 scoring weights, identity thresholds and Stage 5 input limits.

## Reproduction and fixes

The regression cases are in [core stress tests](../tests/hardening.test.ts), [compiled CLI tests](../tests/cli.test.ts) and [Chromium tests](../e2e/flakeguard.spec.ts). Run the focused suites with `npm test -- tests/hardening.test.ts tests/cli.test.ts` and `npm run test:e2e -- --grep hardening`.

| ID | Symptom and failing reproduction | Root cause | Fix and regression check |
| --- | --- | --- | --- |
| D01 | A custom element with a test ID containing both quote styles, a backslash, Japanese text, an emoji and U+200B produced `UNSUPPORTED_SELECTOR` for an exact XPath using `concat`. The UI showed no match count. | The equality predicate in `src/core/query.ts` consumed only one quoted string. | Read one literal at a time and allow `concat` with at least two quoted constants. The mixed-quote test scores 100. Chromium independently evaluates the input XPath and the copied CSS against the same element. Tests also cover embedded brackets and commas, a following position predicate, missing arguments and nonliteral expressions. Arbitrary XPath functions stay unsupported. |
| D02 | `COLOR-CHIP svg[viewBox="0 0 16 16"] linearGradient` returned zero matches instead of one. | The query lowercased names while parse5 restored SVG casing. An initial exact-case fix still disagreed with Chromium for lowercase and uppercase spellings. | `src/core/html.ts` and `query.ts` compare ASCII-folded CSS names on both sides while retaining original parsed names for literal lookups. Chromium supplied the expected counts for six selectors, including child combinators, mixed-case custom elements and SVG attributes. The original unit expectation for lowercase SVG names was corrected using that browser evidence. |
| D03 | A `testsuites` group nested under another `testsuites` rejected the whole JUnit report as `INVALID_REPORT`. | The traversal in `src/core/junit.ts` allowed the plural wrapper only at the root. | Accept nested suite groups in the existing bounded traversal. The regression checks the full suite path, sibling order, literal CDATA, stack trace and assertion classification. Cases still belong under a singular `testsuite`. |
| D04 | Raw ANSI color codes in JUnit attributes or CDATA produced `PARSE_ERROR` and CLI exit 2. Playwright classified a color-split “waiting for locator” message as unknown. | XML rejects literal ESC characters even in CDATA. JSON decodes the color sequence into the middle of the phrase used by the classifier. | Share a narrow SGR color/style remover in `src/core/diagnostics.ts`. Apply it before XML parsing and after JSON message decoding. Tests check clean errors, correct hints, CLI exit 0 and continued rejection of unrelated XML control characters. XML error columns on colorized lines refer to the cleaned text. |
| D05 | Throwing once from the expanded editor’s resize observer left no recovery alert or reset control. | `src/web/main.tsx` mounted the app without a React error boundary. A lifecycle exception could unmount the workspace. | A top-level boundary renders a generic alert and focused reset button. Chromium injects a one-time lifecycle failure, checks that the failure text stays out of the UI and verifies a working audit after reset. Reset restores presets and clears unsaved drafts in both tabs. The boundary covers React render and lifecycle errors. Event handlers and independent asynchronous failures still require their own handling. |

## Further stress checks

| Probe | Outcome |
| --- | --- |
| Escaping and invisible characters | CSS, Playwright and Selenium Java strings round-tripped through formatting checks. Removing U+200B changed the match count from one to zero. An escaped ID with emoji, colon and backslash also resolved uniquely. Chromium executed CSS and XPath. No Java runtime was required. |
| Depth and damaged markup | A target inside 240 sections remained reachable. A 270-level fragment returned `INPUT_TOO_COMPLEX`. A truncated trailing tag retained an earlier button with a recovery warning. A lone unfinished start tag returned `INVALID_HTML`. Unclosed markup with usable Japanese text still healed. |
| Playwright shapes | Missing results and an attempt without a status remained unknown. A pass without optional fields kept null duration and empty errors. Six malformed shapes covering suites, specs, tests, results and error collections returned `INVALID_REPORT`. |
| CLI flags and streams | Compiled subprocesses rejected incompatible role flags, repeated thresholds or formats, missing values, a missing file with a space in its path and duplicate stdin use. Each returned exit 2 and parseable JSON without an unhandled stack. BOM and CRLF stdin with equals-form flags produced gate exits 0, 1 and 2 for pass, policy failure and invalid syntax. The colorized JUnit fix lives in shared core. No separate CLI defect was reproduced. |
| Responsive layout | Chromium checked 320, 390, 768 and 851 CSS pixels wide at 640 pixels tall after font loading. No horizontal page overflow or off-screen controls appeared in the tested states. The tests exercised score details, Selenium copy, editor expansion and close, report submission and an expanded record with a 400-character title and 1,000-character failure. No layout change was needed. |
| Rapid switching | Five edit and tab-switch cycles retained the latest independent drafts, cleared stale results and allowed a new preset run. The existing delayed-upload tests also exercise edits, tab changes and reapplying the same preset. |

## Performance sanity check

Run `npm run build` followed by `node scripts/stress.mjs`. The [measurement script](../scripts/stress.mjs) ran on Node v26.15.0, Windows x64, against the compiled shared engine. Each row used one reference call, two warmups and eight timed calls. Input construction, serialization and equality checks were outside the timer. All 150 repeated outputs matched the corresponding reference byte for byte after JSON serialization. All inputs fit the existing limits.

Each HTML row contains an article and a button. Audit targets the last button. Healing starts from a small original button and searches the large updated snapshot. The byte column counts that large snapshot or the complete report. Each generated report case fails once with a colored locator message and then passes. The log probe puts an incomplete color prefix before a long parameter string and a timeout message in Playwright JSON.

| Operation | Rows, tests or log KiB | Bytes | Median ms | Max ms |
| --- | ---: | ---: | ---: | ---: |
| Audit | 2,000 | 393,780 | 69.65 | 109.55 |
| Audit | 4,000 | 789,780 | 120.43 | 132.45 |
| Audit | 8,000 | 1,581,780 | 231.62 | 257.45 |
| Heal | 2,000 | 393,780 | 65.28 | 85.86 |
| Heal | 4,000 | 789,780 | 118.16 | 133.30 |
| Heal | 8,000 | 1,581,780 | 212.00 | 255.89 |
| Playwright JSON | 250 | 101,931 | 2.00 | 8.00 |
| Playwright JSON | 500 | 203,931 | 4.14 | 5.89 |
| Playwright JSON | 1,000 | 407,931 | 7.57 | 10.40 |
| JUnit XML | 250 | 86,938 | 4.44 | 5.71 |
| JUnit XML | 500 | 173,938 | 4.91 | 7.97 |
| JUnit XML | 1,000 | 347,938 | 12.25 | 21.66 |
| Long log | 256 | 262,266 | 1.86 | 2.20 |
| Long log | 512 | 524,410 | 4.19 | 5.05 |
| Long log | 1,024 | 1,048,698 | 9.38 | 11.77 |

Quadrupling the input count increased median audit time by 3.33×, healing by 3.25×, Playwright by 3.79× and JUnit by 2.76×. The incomplete escape probe preserved the entire message and its timeout hint through 1 MiB. No quadratic trend or regex stall appeared in this sample. These measurements apply to the tested shapes and host. Large synchronous HTML work can still occupy the browser main thread. The timings exclude React rendering and CLI process startup.
