# Stage 5 — Adversarial code review

2026-12-26 · GPT-6 (Codex) · High

Reviewed the shared engine, Node CLI and static React UI at `810b630`. All line references below point to that revision, before fixes. **14 findings fixed** across 4 High, 8 Medium and 2 Low. No findings deferred.

High covers resource exhaustion from untrusted content and incorrect verification of a repair. Medium covers incorrect gate decisions, blocking work and disrupted workflows. Low covers accessibility and presentation gaps. The checks below run in [core regressions](../tests/review.test.ts), [CLI integration tests](../tests/cli.test.ts) and [production-preview Chromium tests](../e2e/flakeguard.spec.ts).

## Input handling and resource use

| ID | Severity | Original location | Concrete risk | Fix and regression |
| --- | --- | --- | --- | --- |
| R01 | High | `src/core/html.ts:57–60`, `query.ts:157–169`, `triage.ts:48–56`, `src/cli/args.ts:44–45`, `src/web/shared.tsx:130–151`, `Auditor.tsx:156–158` | File reads, stdin and pasted content had no size limit. A single large input could exhaust memory or block the browser. Multiple gate files accumulated in memory. | Shared UTF-8 limits, upload size checks, controlled editor validation, bounded file and stdin reads and a gate batch budget. Tested the exact HTML limit, multibyte overflow, both report formats, both snapshots, paste, upload, stdin and batch rejection. |
| R02 | Medium | `src/cli/args.ts:44–45` | A named pipe supplied as a file could block a runner waiting for a writer. Directory behavior depended on the host. | Require a regular file before opening, use nonblocking open and recheck the handle. Keep explicit stdin and close opened files on errors. Tested directory rejection, exit 2, structured errors and absence of stack traces. |
| R03 | High | `src/core/html.ts:57–131`, `locators.ts:35–60`, `query.ts:123–175`, `selectors.ts:16–47` | Repeated ARIA references copied the same text into an arbitrarily large name. Large class lists triggered repeated full-tree queries. Descendant and identity comparisons repeatedly scanned the same ancestors and original attributes. | Cache name text and stable evidence, budget expanded text and diagnostics, bound tree and candidate work, and propagate ancestor matches in document order. Tested repeated references, deep and wide trees, diagnostic floods, class boundaries, oversized generated locators and child versus descendant matching. |
| R04 | High | `src/core/playwright.ts:15–18,70–95`, `junit.ts:16–35,76–104` | Deep suites repeatedly copied growing paths. A long suite name shared by many tests could make serialized identities much larger than the source. | Bound suite depth, collections, records, attempts and cumulative identity text. Tested both formats at excessive depth, repeated XML suite names, excessive records and combined JSON attempts. |
| R05 | Medium | `src/core/junit.ts:56–70` | Each retry searched arrays of retry nodes again, making normalization quadratic for a single case with many markers. | Classify each marker by name and locate the first rerun once. Tested 2,000 alternating markers, source order, the final pass and a contradictory rerun. |
| R06 | Medium | `src/web/shared.tsx:97–103` | The highlighter could restart a greedy attribute match at each word boundary inside a hyphenated string without an equals sign. Repeated scans blocked typing on the UI thread. | Start matches only at the beginning of an attribute token. Chromium checks that a 48,000-character hyphenated sequence and surrounding markup survive unchanged. |

## Scoring, healing and gate decisions

| ID | Severity | Original location | Concrete risk | Fix and regression |
| --- | --- | --- | --- | --- |
| R07 | Medium | `src/core/selectors.ts:90–106` | The programmatic gate honored an inherited minimum score. A sparse array could pass without running any audit because array mapping skips holes. | Reject inherited policy and missing array entries with exit 2. Tested both alongside an ordinary below-threshold audit. |
| R08 | Medium | `src/core/query.ts:37–49` | The parser accepted `#go[title=foo/bar]` and the ID could earn a passing gate score for invalid CSS. | Validate unquoted equality values after masking escapes and quoted text. Tested error exit 2 and successful quoted and escaped equivalents. |
| R09 | Medium | `src/core/query.ts:25–30,65–70` | Exact string comparison reported one CSS match for two HTML buttons with `type="submit"` and `type="SUBMIT"`. Chromium matched both, invalidating the uniqueness score. | Compare HTML CSS type values with ASCII case folding. Verified the count against Chromium and kept literal XPath and custom attributes case-sensitive. |
| R10 | High | `src/core/html.ts:88,111–130`, `selectors.ts:16–32` | The first duplicate ID could supply an unrelated label. A repeated ID also contributed 35 identity points directly. An input with only a shared placeholder and tag could reach 65 and receive a verified repair. | Warn on duplicate IDs, ignore ambiguous label references and require unique ID evidence in both snapshots. Tested label and ARIA references plus duplication on either side. The placeholder and tag now earn 30 and no repair. |

## Browser behavior, accessibility and CLI parity

| ID | Severity | Original location | Concrete risk | Fix and regression |
| --- | --- | --- | --- | --- |
| R11 | Medium | `src/web/shared.tsx:5–17,137–152`, `Auditor.tsx:134–165`, `Triage.tsx:80–108` | A delayed upload captured an old draft and could undo sibling edits or overwrite a reapplied preset. A failed read could leave previous results visible. | Merge edits into current state, invalidate reads on replacement or unmount, disable analysis during reads and clear stale results on input errors. Tested delayed reads across edits, same-value presets and tab changes, plus unreadable and empty files. |
| R12 | Medium | `src/web/shared.tsx:39–45,58–82` | The success timer also dismissed the manual fallback two seconds after clipboard failure. Keyboard users could lose the selection before copying. | Time only successful copies, select the manual field and restore focus on close. Tested unavailable clipboard, three seconds of browser clock time, selection, Escape and return focus. |
| R13 | Low | `src/web/Auditor.tsx:40,178–180`, `Triage.tsx:115–117` | Completion regions mounted already populated on each run, so assistive technology could miss updates. The score had no numeric meter semantics. | Keep atomic status regions mounted within the active workspace and expose a named 0–100 meter. Chromium checks node continuity, status text, alert recovery, meter values and keyboard tab navigation. |
| R14 | Low | `src/cli/output.ts:64`, `src/web/Triage.tsx:70` | The same retry appeared as attempt 1 in CLI text and attempt 2 in the browser. | Use one-based numbers in both displays and retain zero-based JSON ordinals. CLI tests check the first failed attempt and second passing attempt. |

## Limits and review boundaries

These limits are review decisions for synchronous local processing. Oversized or excessively complex inputs produce diagnostics. File contents are never silently truncated for analysis.

- Each selector field allows 4 KiB, each snapshot 2 MiB and each report 8 MiB. CLI gate files together allow 16 MiB. A shared file counts once.
- HTML analysis allows 20,000 elements, depth 256, 1,000 warnings per analysis, 128 distinct classes on a candidate target and a 4 Mi UTF-16 code-unit budget for expanded name text per snapshot. Generated selectors over the selector limit are omitted.
- Reports allow depth 128, 10,000 tests and 16 Mi UTF-16 code units of identity fields including repeated context. XML allows 50,000 elements. Playwright allows 50,000 entries per parsed collection and 50,000 attempts overall.
- HTML and JSON tree checks follow parsing. The byte caps limit parser input, with no guarantee of a fixed peak heap or wall time. Chromium tests check DOM accessibility semantics. They do not measure actual screen-reader speech.

No prototype mutation was found in report parsing. Prototype-like JSON keys remained data in tests. R07 concerns inherited configuration read by the core API. The XML parser already rejects DTDs. HTML snapshots use inert parsing and React renders user content as text. The Chromium markup checks found no injected elements. CLI file paths are caller-selected local paths, and the existing terminal formatter strips control characters. Strict typechecking includes unused locals and parameters. No separate dead-code finding was substantiated.

## Verification after the fixes

| Gate | Observed result |
| --- | --- |
| `npm run typecheck` | Both TypeScript checks passed with zero errors. |
| `npm test` | Vitest passed 126 of 126 tests in three files. |
| `npm run build` | CLI compilation and Vite production build passed. |
| `npm run test:e2e` | Chromium passed 23 of 23 tests against a fresh production preview. The browser error checks passed. |

All four commands exited 0. Across both suites, 149 tests passed with zero failed or skipped.
