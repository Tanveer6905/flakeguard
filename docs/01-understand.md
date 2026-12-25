# FlakeGuard — Stage 1: Understand

**2026-12-25 · One-month MVP · One developer**

## 1. Problem statement

A checkout test clicks **Pay now**. After a redesign, the button still works, but the test times out. A QA engineer has to compare two versions of the page, check whether checkout actually broke, and find a locator that still selects the intended button.

| Change | What the engineer has to investigate |
| --- | --- |
| A banner pushes the checkout section down one position | A positional XPath such as `/html/body/main/div[2]/button` can point to a different button. A passing click can hide the mistake. |
| A rebuild changes `.pay_a71cf` to `.pay_b923e` | A selector tied to a generated CSS hash stops matching even though the control is unchanged. |
| `Pay now` becomes `Pay&nbsp;now` or gains a line break | The label looks familiar, but exact string comparisons can fail. The difference is hard to spot in a failure log. |
| A layout wrapper is added around the button | `form > button` loses its direct child. The engineer must check whether a broader replacement also matches a second action. |

Reports add a second source of wasted time. A failed attempt followed by a passing retry can appear alongside persistent failures and skipped tests. Counting each attempt as a separate failure inflates the queue. Merging tests by title alone can make failures in one browser look intermittent because another browser passed. Reviewers need the attempts behind each conclusion to decide what to reproduce first.

## 2. Primary users and core jobs

1. **Instant web audit and repair — QA engineer.** Paste a selector and HTML into the browser to see its stability score, risk factors, and match count. Add the updated HTML to compare the original target with possible replacements. Review the evidence and copy a verified locator in the desired format.
2. **Flaky report triage — developer on CI duty.** Open a Playwright JSON or JUnit XML report. Group attempts by test and execution context, inspect failures that recovered on retry, and separate them from unresolved failures. Use the failure message and attempt order to choose the next reproduction step.
3. **Pull request gate — repository maintainer.** Run the Node.js CLI through a GitHub Action against checked-in selectors and HTML fixtures. Set a minimum stability score. Read which selector failed, its score, and its match count in the job log, then fix the issue and rerun the check.

## 3. Functional requirements and measurable success criteria

These are acceptance targets for the MVP. The scoring weights, supported selector syntax, and report field mappings belong in Stage 2.

| Requirement | Acceptance check |
| --- | --- |
| Deterministic stability score | Every supported selector receives an integer from 0 to 100, with higher scores indicating greater stability. Show the contributing factors. On the checkout fixture, a unique, unchanged test ID scores higher than a positional XPath or a generated class targeting the same button. |
| Shared results | Keep scoring, parsing, healing, and triage in a pure, dependency-light TypeScript module under `src/core`. Run each fixture 10 times through both the web and CLI entry points. Scores, reasons, match counts, candidate ordering, and triage results must agree on every run. |
| Uniqueness and healing | Report the actual match count separately from the score. Require one original match to establish the target. With a new snapshot, check that the candidate matches exactly one element and that its identifying features agree with the original. Show the supporting features. Withhold a verified repair when evidence is insufficient or candidates tie. |
| Copyable output | Offer Playwright TypeScript, Selenium Java, and plain CSS for supported targets. On each positive fixture, all three forms must select the same single intended element, including when attribute values contain quotes. Flag an unsupported form if it cannot represent the target reliably. |
| Report triage | Parse Playwright JSON and JUnit XML. Mark a test as flaky when a failed attempt is followed by a passing retry in the same execution context. Keep unresolved failures, first-attempt passes, and skipped tests separate. Count each logical test once and retain its attempts and failure details. A lone failure stays unresolved. |
| CI gate | For a configured minimum of 70, a unique selector scoring 70 passes and one scoring 69 fails. Zero or multiple matches fail at any score. Invalid input gives an actionable error and a nonzero exit. The Action and CLI must agree on the same inputs. |
| Local operation | After loading the static Vite/React app or installing the CLI, disable network access and verify that auditing, healing, and triage still work. The GitHub Action runs the same analysis locally on its runner. FlakeGuard requires no backend, database, account, or API key and makes no network requests during analysis. |

## 4. Day-one edge cases and failure modes

| Input or condition | Expected behavior |
| --- | --- |
| Empty or malformed HTML | Reject empty input. Recover usable markup where possible and surface detected parse issues. Never execute embedded scripts or fetch referenced assets. Explain when a target cannot be evaluated. |
| Invalid selector, no match, or duplicate matches | Distinguish invalid syntax from a valid selector with zero matches. For duplicates, show the count and distinguishing attributes. Never silently choose the first element. |
| Whitespace, `&nbsp;`, or literal U+00A0 | Decode HTML entities and collapse whitespace for label comparison. Preserve raw attribute values and evaluate the emitted selector against the actual snapshot. Treat identical normalized labels as ambiguous without further evidence. |
| Missing IDs, test IDs, classes, or labels | Use available attributes and ancestor context. Explain missing evidence. Never invent an attribute or present a guess as verified. |
| Nested elements or shadow DOM | Account for text inside descendants such as `<button><span>Pay now</span></button>`. Preserve the button as the target. Flag unsupported shadow boundaries and content absent from the snapshot. Do not claim uniqueness inside an inaccessible root. |
| Empty, corrupt, or unexpected XML/JSON | Identify the format and error location when available. Distinguish a valid zero-test suite from unreadable input. Never report a parse failure as a clean run. Disable XML external entity resolution. |
| Duplicate test titles or absent retry history | Keep distinct suites, files, and projects separate when identifiers are available. If the report cannot link or order attempts, show the uncertainty. A repeated title alone is insufficient evidence of flakiness. |

## 5. Explicit non-goals

The first month covers supplied snapshots and reports, a static web app, a CLI, and a thin GitHub Action. The following stay out of scope.

- **Live browser automation.** No crawling authenticated sites, replaying application JavaScript, or inspecting closed shadow roots.
- **Automatic source changes.** No rewriting test suites, committing fixes, or opening repair PRs. A human reviews each suggestion.
- **Hosted infrastructure.** No accounts, cloud report storage, historical dashboards, or external AI services.
- **Universal compatibility.** No additional report formats, language bindings, or full emulation of every browser-specific selector engine.
- **Root-cause prediction.** No statistical flake forecasting, automatic quarantine, or claim that a retry proves why a test failed.
