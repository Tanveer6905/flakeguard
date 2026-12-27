---
name: flakeguard-check
description: Run FlakeGuard selector audits, drift healing, report triage, CLI gate checks and repository verification when checking selectors, QA reports or FlakeGuard changes.
---

# FlakeGuard checks

Read `AGENTS.md`. Work from the repository root. Use `npm ci` for a clean install and `npm run build:cli` to refresh the CLI before running checks. Substitute the requested paths and selectors for these fixture examples.

```sh
node dist/cli/index.js audit --html fixtures/checkout.before.html --selector .pay_a71cf --updated-html fixtures/checkout.after.html
node dist/cli/index.js triage --format playwright-json --report fixtures/playwright.json --json
node dist/cli/index.js triage --format junit-xml --report fixtures/junit.xml --json
node dist/cli/index.js gate --html fixtures/checkout.after.html --kind testId --selector pay --min-score 70
```

- Omit `--updated-html` for one snapshot. Report the score, match count and diagnostics. Recommend a replacement only when the result includes a verified target. The checkout example heals to `[data-testid="pay"]`.
- For triage, distinguish recovered flakes from unresolved failures and include cause hints. A valid report can exit 0 with failures. Use `--json` for structured stdout and check stderr for diagnostics.
- Gate requires exactly one match and an inclusive minimum of 70 by default. The example exits 0. Without `--kind testId`, using `button` on the same file exits 1 for duplicates and `'['` exits 2 for invalid CSS. Report the actual exit code and cause.

For repository verification, run `npm run typecheck`, `npm test`, `npm run build` and `npm run test:e2e`. Install Chromium first if needed with `npx playwright install chromium` or add `--with-deps` on a fresh Linux runner. Keep port 4173 free. Report pass, failure and skip counts and any blocked checks.

Keep scoring in `src/core`. Before changing weights or thresholds, check `docs/02-plan.md` and add regression tests for scores, ordering and gate boundaries. Never adjust weights to make a fixture pass.
