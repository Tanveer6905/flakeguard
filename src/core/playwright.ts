import { nonempty, reject, stripColors } from "./diagnostics.js";
import { complexity, reportBudget } from "./limits.js";
import type { RawAttempt, RawTest } from "./triage.js";

type Entry = Record<string, unknown>;

function invalid(field: string): never {
  reject(field, "INVALID_REPORT", "Invalid Playwright JSON field: " + field);
}

function object(value: unknown, field: string): Entry {
  if (typeof value !== "object" || !value || Array.isArray(value)) invalid(field);
  return value as Entry;
}

function entries(value: unknown, field: string): Entry[] {
  if (!Array.isArray(value)) invalid(field);
  if (value.length > 50000) complexity("content");
  return value.map(v => object(v, field));
}

function optional(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function message(error: Entry): string {
  return stripColors([optional(error.type), optional(error.message) || optional(error.value) || optional(error.stack)]
    .filter(Boolean).join(" "));
}

function attempt(result: Entry, ordinal: number): RawAttempt {
  const sourceStatus = optional(result.status) || "unknown";
  const state = sourceStatus === "passed" ? "pass" : sourceStatus === "skipped" ? "skip"
    : sourceStatus === "failed" || sourceStatus === "timedOut" ? "fail" : "unknown";
  const durationMs = typeof result.duration === "number" && Number.isFinite(result.duration) && result.duration >= 0
    ? result.duration : null;
  const errors = result.errors === undefined ? [] : entries(result.errors, "results.errors").map(message).filter(Boolean);
  if (!errors.length && result.error) errors.push(message(object(result.error, "result.error")));
  return { ordinal, sourceStatus, state, durationMs, errors };
}

function normalizeResults(test: Entry): Pick<RawTest, "attempts" | "uncertainty"> {
  const results = test.results === undefined ? [] : entries(test.results, "results");
  if (results.length === 1 && results[0].retry === undefined) return { attempts: results.map(attempt) };
  const index = (result: Entry) => typeof result.retry === "number" ? result.retry : -1;
  const sorted = [...results].sort((a, b) => index(a) - index(b));
  if (sorted.some((result, i) => result.retry !== i)) {
    return { attempts: results.map(attempt), uncertainty: "Missing, duplicate or noncontiguous retry indices." };
  }
  return { attempts: sorted.map(attempt) };
}

export function parsePlaywright(raw: string) {
  const content = raw.replace(/^\uFEFF/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    const message = String(error);
    const match = /in JSON at position (\d+)/.exec(message);
    // Some engines include only a snippet. Do not invent a location at EOF.
    if (!match && !message.includes("Unexpected end of JSON input")) {
      reject("content", "PARSE_ERROR", "Malformed Playwright JSON.");
    }
    const end = match ? Number(match[1]) : content.length;
    const lines = content.slice(0, end).split(/\r\n?|\n/);
    reject("content", "PARSE_ERROR", "Malformed Playwright JSON.", {
      line: lines.length, column: lines[lines.length - 1].length + 1,
    });
  }
  const root = object(parsed, "content");
  const runErrors = root.errors === undefined ? [] : entries(root.errors, "errors").map(message);
  const records: RawTest[] = [];
  const countRecord = reportBudget();
  let attempts = 0;
  const stack = entries(root.suites, "suites").reverse().map(suite => ({ suite, path: [] as string[], file: "" }));
  while (stack.length) {
    const current = stack.pop()!;
    const { suite } = current;
    if (current.path.length >= 128) complexity("content");
    const path = [...current.path, optional(suite.title)];
    const file = optional(suite.file) || current.file;
    for (const spec of entries(suite.specs, "specs")) {
      if (!nonempty(spec.title)) invalid("spec.title");
      for (const test of entries(spec.tests, "tests")) {
        if (Array.isArray(test.results)) attempts += test.results.length;
        if (attempts > 50000) complexity("content");
        const project = optional(test.projectId) || optional(test.projectName);
        countRecord(path, optional(spec.file) || file, optional(spec.id), spec.title, project);
        records.push({
          title: spec.title,
          identity: [optional(spec.file) || file, path, optional(spec.id), spec.title, project, records.length],
          expectedStatus: optional(test.expectedStatus),
          aggregate: optional(test.status),
          ...normalizeResults(test),
        });
      }
    }
    if (suite.suites !== undefined) {
      for (const nested of entries(suite.suites, "suites").reverse()) stack.push({ suite: nested, path, file });
    }
  }
  return { records, runErrors };
}
