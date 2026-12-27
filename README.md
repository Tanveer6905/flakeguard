# FlakeGuard

[![CI](https://github.com/Tanveer6905/flakeguard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Tanveer6905/flakeguard/actions/workflows/ci.yml)

[Open FlakeGuard](https://flakeguard.vercel.app) · [GitHub repository](https://github.com/Tanveer6905/flakeguard)

FlakeGuard checks selector stability against saved HTML and summarizes Playwright JSON and JUnit XML reports locally.

## Static web app

Run `npm ci` and `npm run dev`, then open the local URL printed by Vite. Choose a quick preset to run an example. You can also paste or upload your own HTML snapshots or test report. Analysis runs in the browser using the shared TypeScript core.

Use `npm run build:web` to build the static app and serve **`dist/web/`** as the site root. All assets use relative URLs. `npm run build:cli` emits the Node entry point under `dist/cli/` and its shared modules under `dist/core/`. `npm run build` builds both targets.

## Verification

The [CI workflow](.github/workflows/ci.yml) runs on pull requests and pushes to `main`. It installs locked dependencies on Ubuntu with Node 22. To reproduce the checks locally, use Node 22.12 or later on the 22.x line and run these commands from the repository root.

```sh
npm ci
npm run typecheck
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:e2e
```

Vitest runs the core and CLI suites and excludes `e2e/`. Playwright rebuilds both targets and starts a fresh production preview on `127.0.0.1:4173`. Keep that port free. On a workstation with browser dependencies already installed, `npx playwright install chromium` is sufficient for the browser installation step.

If browser tests fail, download `playwright-failure` from the [workflow run](https://github.com/Tanveer6905/flakeguard/actions/workflows/ci.yml). CI uploads the HTML report and available traces only on failure and retains them for seven days. After extracting the artifact, run `npx playwright show-report playwright-report` from its root. Failures before the browser suite may have no report.

The [flakeguard-check skill](.codex/skills/flakeguard-check/SKILL.md) gives Codex fixture commands and expected gate outcomes.

## CLI

Run `npm ci` to install dependencies. The npm script builds the CLI before each run. Use `--silent` to keep npm messages out of JSON output.

```sh
npm run --silent cli -- --help
npm run --silent cli -- audit --html fixtures/checkout.before.html --selector .pay_a71cf --updated-html fixtures/checkout.after.html
npm run --silent cli -- triage --format playwright-json --report fixtures/playwright.json --json
npm run --silent cli -- triage --format junit-xml --report fixtures/junit.xml
npm run --silent cli -- gate --html fixtures/checkout.after.html --kind testId --selector pay --min-score 70
```

For repeated runs, build once with `npm run build` and invoke `node dist/cli/index.js` or `npm exec --offline -- flakeguard`. Use `-` in place of one file path to read UTF-8 input from stdin.

- **Audit** checks one selector. Add `--updated-html` to compare snapshots and see whether a repair could be verified. CSS is the default. Paths beginning with `/` use XPath. Set `--kind` to `css`, `xpath`, `testId`, `label`, `placeholder`, or `role`. Role queries also require a name, for example `--kind role --selector button --name "Pay now"`.
- **Triage** preserves separate attempts and reports likely causes. A valid report exits successfully even if it contains failures.
- **Gate** checks every selector against an inclusive minimum score of 70 by default. Repeat `--selector` for a batch. Supply one shared `--html` file or repeat `--html` once per selector in matching order. A supplied `--kind` applies to the batch.

All commands accept `--json` to write a single structured result to stdout. Diagnostics also go to stderr.

| Exit | Meaning |
| --- | --- |
| 0 | Successful audit or triage, or every gate check passed |
| 1 | At least one gate selector scored below the minimum or matched zero or multiple elements |
| 2 | Invalid input or execution error, including any invalid selector in a gate batch |
