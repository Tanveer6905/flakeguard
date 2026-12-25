import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import type { FlakyReportInput, GateConfig, Locator, SelectorAuditInput } from "../core/index.js";

export const usage = [
  "FlakeGuard",
  "  flakeguard audit --html FILE --selector QUERY [--updated-html FILE]",
  "  flakeguard triage --format playwright-json|junit-xml --report FILE",
  "  flakeguard gate --html FILE --selector QUERY [--selector QUERY ...] [--min-score N]",
  "",
  "Use - for stdin in one file argument. Add --json for machine-readable output.",
  "Selectors default to CSS, or XPath for paths starting with /.",
  "Override with --kind css|xpath|testId|label|placeholder|role.",
  "For role queries use --kind role --selector button --name 'Pay now'.",
  "Gate accepts one shared HTML file or one --html per selector, paired in order.",
  "The minimum score defaults to 70. Every selector must match exactly once.",
  "Exit codes  0 success, 1 gate rejected, 2 input or execution error.",
].join("\n");

type Command =
  | { command: "help" }
  | { command: "audit"; input: SelectorAuditInput }
  | { command: "triage"; input: FlakyReportInput }
  | { command: "gate"; inputs: SelectorAuditInput[]; config: GateConfig };

export class UsageError extends Error {}

function required(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new UsageError("Supply --" + name + " with a nonempty value.");
  return value;
}

function locator(value: string, kind?: string, name?: string): Locator {
  required(value, "selector");
  if (kind === "role") return { kind, role: value, name: required(name, "name") };
  if (name !== undefined) throw new UsageError("--name requires --kind role.");
  switch (kind) {
    case undefined: return { kind: value.trimStart().startsWith("/") ? "xpath" : "css", value };
    case "css": case "xpath": case "testId": case "label": case "placeholder": return { kind, value };
    default: throw new UsageError("Unknown --kind. See flakeguard --help.");
  }
}

function read(path: string): string {
  return readFileSync(path === "-" ? 0 : path, "utf8").replace(/^\uFEFF/, "");
}

export function parseCommand([command, ...args]: string[]): Command {
  if (command === "--help" || command === "-h") return { command: "help" };
  if (command !== "audit" && command !== "gate" && command !== "triage") {
    throw new UsageError("Choose audit, triage or gate. See flakeguard --help.");
  }
  const { values, tokens } = parseArgs({
    args, tokens: true,
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      html: { type: "string", multiple: true },
      selector: { type: "string", multiple: true },
      kind: { type: "string" },
      name: { type: "string" },
      "updated-html": { type: "string" },
      "min-score": { type: "string" },
      format: { type: "string" },
      report: { type: "string" },
    },
  });
  if (values.help) return { command: "help" };
  const allowed = command === "triage" ? ["format", "report"]
    : ["html", "selector", "kind", "name", command === "gate" ? "min-score" : "updated-html"];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    const { name } = token;
    if (name !== "json" && !allowed.includes(name)) throw new UsageError("--" + name + " is invalid for " + command + ".");
    const repeatable = command === "gate" && (name === "html" || name === "selector");
    if (!repeatable && seen.has(name)) throw new UsageError("Repeated option --" + name + ".");
    seen.add(name);
  }

  if (command === "triage") {
    const { format } = values;
    if (format !== "playwright-json" && format !== "junit-xml") {
      throw new UsageError("Use --format playwright-json or --format junit-xml.");
    }
    return { command, input: { format, content: read(required(values.report, "report")) } };
  }

  const { html = [], selector = [], kind, name } = values;
  if (!html.length || !selector.length) throw new UsageError("Supply --html FILE and --selector QUERY.");
  if (html.length !== 1 && html.length !== selector.length) {
    throw new UsageError("Supply one shared --html file or one file per selector.");
  }
  const updated = values["updated-html"];
  if ([...html, updated].filter(file => file === "-").length > 1) {
    throw new UsageError("Only one file argument can read stdin.");
  }
  const locators = selector.map(query => locator(query, kind, name));
  if (command === "audit") {
    const input: SelectorAuditInput = { selector: locators[0], html: read(required(html[0], "html")) };
    if (updated !== undefined) input.updatedHtml = read(required(updated, "updated-html"));
    return { command, input };
  }

  const minimum = values["min-score"];
  if (minimum !== undefined && !/^\d+$/.test(minimum)) {
    throw new UsageError("Supply an integer --min-score from 0 to 100.");
  }
  const snapshots = html.map(file => read(required(file, "html")));
  return {
    command,
    inputs: locators.map((selector, i) => ({ html: snapshots[i] ?? snapshots[0], selector })),
    config: minimum === undefined ? {} : { minScore: Number(minimum) },
  };
}
