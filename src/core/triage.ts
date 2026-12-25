import { analyze, nonempty, reject } from "./diagnostics.js";
import { checkSize } from "./limits.js";
import { parseJUnit } from "./junit.js";
import { parsePlaywright } from "./playwright.js";
import type {
  Attempt, CauseHint, FlakyReportInput, Outcome, Result, TestRecord, TriageSummary,
} from "./types.js";

export type RawAttempt = Omit<Attempt, "cause">;
export interface RawTest extends Pick<TestRecord, "identity" | "title" | "expectedStatus"> {
  attempts: RawAttempt[];
  uncertainty?: string;
  aggregate?: string;
}

const patterns: [CauseHint["category"], string[]][] = [
  ["selector", ["strict mode violation", "no such element", "stale element", "waiting for locator", "element not found"]],
  ["network", ["econnreset", "econnrefused", "enotfound", "net::err_"]],
  ["environment", ["browser has been closed", "worker process exited", "out of memory"]],
  ["assertion", ["assertionerror", "assertion failed", "expect("]],
  ["timeout", ["timeout", "timed out"]],
];

function classify(attempt: RawAttempt): CauseHint | null {
  if (attempt.state !== "fail") return null;
  const text = attempt.errors.join(" ").toLowerCase();
  for (const [category, phrases] of patterns) {
    const evidence = phrases.find(p => text.includes(p));
    if (evidence) return { category, evidence };
  }
  return attempt.sourceStatus === "timedOut"
    ? { category: "timeout", evidence: "timedOut" }
    : { category: "unknown", evidence: null };
}

function outcomeOf(test: RawTest): Outcome {
  const { attempts, expectedStatus } = test;
  if (test.uncertainty || !attempts.length || attempts.some(a => a.state === "unknown")) return "unknown";
  if (attempts.every(a => a.state === "skip")) return "skipped";
  if (expectedStatus === "failed" && attempts.every(a => a.sourceStatus === "failed")) return "expectedFailure";
  if (expectedStatus === "failed" || expectedStatus === "skipped") return "unresolved";
  const final = attempts[attempts.length - 1].state;
  if (final === "fail") return "unresolved";
  if (final === "pass" && attempts.some(a => a.state === "fail")) return "flaky";
  if (attempts.every(a => a.state === "pass")) return "passed";
  return "unknown";
}

export function triageReport(input: FlakyReportInput): Result<TriageSummary> {
  return analyze(warnings => {
    if (!input || !["playwright-json", "junit-xml"].includes(input.format)) {
      reject("format", "INVALID_REPORT", "Select playwright-json or junit-xml.");
    }
    const { format, content } = input;
    checkSize(content, "report", "content");
    if (!nonempty(content)) reject("content", "EMPTY_INPUT", "Supply a nonempty " + format + " report.");
    const { records, runErrors } = format === "playwright-json" ? parsePlaywright(content) : parseJUnit(content);
    const counts: TriageSummary["counts"] = {
      unknown: 0, skipped: 0, expectedFailure: 0, unresolved: 0, flaky: 0, passed: 0,
    };
    const tests = records.map((record, i): TestRecord => {
      const { title, identity, expectedStatus, aggregate } = record;
      const attempts = record.attempts.map(a => ({ ...a, cause: classify(a) }));
      const outcome = outcomeOf(record);
      const warn = (code: string, message: string) =>
        warnings.push({ code, message: title + ": " + message, field: "tests[" + i + "]" });
      if (outcome === "unknown") warn("UNCERTAIN_OUTCOME", record.uncertainty ?? "Incomplete or conflicting attempts.");
      if (outcome === "unresolved" && (expectedStatus === "failed" || expectedStatus === "skipped")) {
        warn("UNEXPECTED_RESULT", attempts.at(-1)?.state === "pass" ? "Unexpected pass." : "Unexpected result.");
      }
      const derived = outcome === "passed" || outcome === "expectedFailure" ? "expected"
        : outcome === "unresolved" ? "unexpected" : outcome;
      if (aggregate && derived !== aggregate) warn("STATUS_MISMATCH", "Reported status disagrees with attempts.");
      counts[outcome]++;
      const cause = attempts.filter(a => a.state === "fail").at(-1)?.cause ?? null;
      return { identity, title, ...(expectedStatus ? { expectedStatus } : {}), attempts, outcome, cause };
    });
    if (!tests.length) warnings.push({ field: "content", code: "NO_TESTS", message: "No tests found." });
    return { format, total: tests.length, counts, tests, runErrors };
  });
}
