import type {
  CandidateLocator, Diagnostic, DriftHealingResult, Factor, GateResult, Locator, TriageSummary,
} from "../core/index.js";

// Keep untrusted selector and report text on one terminal line.
function oneLine(text: string): string {
  return text.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, " ");
}

export function diagnostics(items: Diagnostic[], prefix = "") {
  for (const item of items) {
    const location = item.line ? " (" + item.line + ":" + item.column + ")" : "";
    console.error(oneLine(item.code + " " + prefix + item.field + location + " — " + item.message));
  }
}

function describe(locator: Locator): string {
  return locator.kind === "role" ? "role " + locator.role + " " + JSON.stringify(locator.name)
    : locator.kind + " " + locator.value;
}

function reasons(factors: Factor[]): string {
  return factors.map(f => (f.points > 0 ? "+" : "") + f.points + " " + f.explanation).join(", ");
}

function health(candidate: CandidateLocator): string {
  return oneLine(describe(candidate.locator)) + "  score " + candidate.score + "/100  matches " + candidate.matchCount
    + "\n  " + reasons(candidate.factors);
}

function copies({ outputs }: CandidateLocator): string {
  if (typeof outputs.css !== "string") return outputs.css.unsupported;
  return Object.entries(outputs).map(([kind, value]) =>
    "  " + kind + "  " + oneLine(typeof value === "string" ? value : value.unsupported)).join("\n");
}

export function auditText(result: CandidateLocator | DriftHealingResult): string {
  if (!("original" in result)) return health(result) + "\n" + copies(result);
  const lines = [
    "Original  " + health(result.original),
    "Updated snapshot  " + result.status + "  original selector matches " + result.updatedMatchCount,
  ];
  for (const target of result.candidates.slice(0, 2)) {
    if (target.identityScore > 0) {
      lines.push("  Element " + target.documentIndex + "  identity " + target.identityScore + "/100  " + reasons(target.evidence));
    }
  }
  if (result.verified) lines.push("Verified  " + health(result.verified), copies(result.verified));
  else lines.push("No verified repair.");
  return lines.join("\n");
}

export function triageText(result: TriageSummary): string {
  const counts = Object.entries(result.counts).map(([key, count]) => key + " " + count);
  const lines = [result.format + "  total " + result.total + "  " + counts.join("  ")];
  for (const error of result.runErrors) lines.push("Run error  " + oneLine(error));
  for (const test of result.tests) {
    const cause = test.cause ? "  hint " + test.cause.category : "";
    const context = test.identity.flat().filter(part => typeof part === "string" && part && part !== test.title);
    const suffix = context.length ? "  (" + context.join(" / ") + ")" : "";
    lines.push(oneLine(test.outcome + "  " + test.title + cause + suffix));
    for (const attempt of test.attempts) {
      const time = attempt.durationMs === null ? "" : "  " + attempt.durationMs + " ms";
      lines.push("  #" + (attempt.ordinal + 1) + " " + oneLine(attempt.sourceStatus) + time);
      for (const error of attempt.errors) lines.push("    " + oneLine(error));
    }
  }
  return lines.join("\n");
}

export function gateText(result: GateResult, selectors: Locator[]): string {
  const verdict = ["PASS", "FAIL", "ERROR"][result.exitCode];
  const lines = ["Gate " + verdict + "  minimum " + (result.minScore ?? "invalid") + "  required matches 1"];
  result.audits.forEach((entry, index) => {
    const summary = entry.ok ? health(entry.value) : oneLine(describe(selectors[index])) + "  invalid input";
    lines.push("[" + index + "] " + summary);
  });
  return lines.join("\n");
}
