export type Locator =
  | { kind: "css" | "xpath" | "testId" | "label" | "placeholder"; value: string }
  | { kind: "role"; role: string; name: string };

export interface SelectorAuditInput {
  html: string;
  selector: Locator;
  updatedHtml?: string;
}

export interface Factor {
  rule: string;
  points: number;
  explanation: string;
}

export type Output = string | { unsupported: string };
export interface Outputs {
  playwrightTs: Output;
  seleniumJava: Output;
  css: Output;
}

export interface CandidateLocator {
  locator: Locator;
  score: number;
  matchCount: number;
  factors: Factor[];
  outputs: Outputs;
}

export interface Target {
  documentIndex: number;
  identityScore: number;
  evidence: Factor[];
  locators: CandidateLocator[];
}

export interface DriftHealingResult {
  original: CandidateLocator;
  updatedMatchCount: number;
  status: "unchanged" | "healed" | "ambiguous" | "insufficient" | "invalid-original";
  candidates: Target[];
  verified: CandidateLocator | null;
}

export interface GateConfig {
  minScore?: number;
}

export interface GateResult {
  exitCode: 0 | 1 | 2;
  minScore: number | null;
  audits: Result<CandidateLocator>[];
  diagnostics: Diagnostic[];
}

export interface FlakyReportInput {
  format: "playwright-json" | "junit-xml";
  content: string;
}

export type Outcome = "unknown" | "skipped" | "expectedFailure" | "unresolved" | "flaky" | "passed";

export interface CauseHint {
  category: "selector" | "network" | "environment" | "assertion" | "timeout" | "unknown";
  evidence: string | null;
}

export interface Attempt {
  ordinal: number;
  sourceStatus: string;
  state: "pass" | "fail" | "skip" | "unknown";
  durationMs: number | null;
  errors: string[];
  cause: CauseHint | null;
}

export interface TestRecord {
  identity: (string | number | string[])[];
  title: string;
  attempts: Attempt[];
  outcome: Outcome;
  expectedStatus?: string;
  cause: CauseHint | null;
}

export interface TriageSummary {
  format: FlakyReportInput["format"];
  total: number;
  counts: Record<Outcome, number>;
  tests: TestRecord[];
  runErrors: string[];
}

export interface Diagnostic {
  code: string;
  field: string;
  message: string;
  line?: number;
  column?: number;
}

export type Result<T> =
  | { ok: true; value: T; warnings: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] };
