# AGENTS.md — FlakeGuard Repository Rules

## Project Mission
FlakeGuard is a deterministic TypeScript tool (Web UI + Node.js CLI + GitHub Action) that audits brittle UI selectors, heals selector drift across HTML snapshots, and triages flaky test reports (Playwright JSON / JUnit XML).

## Tech Stack & Constraints
- Runtime: Node.js + TypeScript (strict mode). No Python dependencies.
- Frontend: Vite + React + TypeScript (static deployable to Vercel, zero backend/DB required).
- Testing: Vitest for unit/integration tests; Playwright for browser E2E verification.
- Core rule: All scoring, parsing, and triage logic lives in a pure, dependency-light `src/core` module shared by both the Web UI and CLI.

## Model & Reasoning-Effort Policy
- Use **High** reasoning for architecture, scoring/healing algorithms, root-cause debugging, and security/edge-case code review.
- Use **Medium** reasoning for feature implementation, UI wiring, CLI commands, and test authoring.
- Use **Low** reasoning for scaffolding, formatting, fixture generation, and documentation updates.
- Log every stage and reasoning-effort decision in `docs/CODEX_EVIDENCE_PACK.md`.

## Definition of Done (Every Change)
1. Typecheck (`npm run typecheck`) passes with zero errors.
2. Unit and edge-case tests (`npm test`) pass with zero skipped assertions.
3. No fabricated test results, console outputs, or coverage claims.
4. Keep commits small, single-purpose, and tied to a lifecycle stage (e.g., `stage-1: ...`, `stage-3: ...`).
5. Never commit secrets, personal paths, or unrelated files.
