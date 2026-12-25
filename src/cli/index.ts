#!/usr/bin/env node
import { auditSelector, evaluateGate, triageReport, type Result } from "../core/index.js";
import { parseCommand, usage, UsageError } from "./args.js";
import { auditText, diagnostics, gateText, triageText } from "./output.js";

const args = process.argv.slice(2);
const json = args.includes("--json");

function print<T>(result: Result<T>, render: (value: T) => string): number {
  if (json) console.log(JSON.stringify(result));
  else if (result.ok) console.log(render(result.value));
  diagnostics(result.ok ? result.warnings : result.diagnostics);
  return result.ok ? 0 : 2;
}

function run(): number {
  const request = parseCommand(args);
  switch (request.command) {
    case "help":
      console.log(usage);
      return 0;
    case "audit":
      return print(auditSelector(request.input), auditText);
    case "triage":
      return print(triageReport(request.input), triageText);
    case "gate": {
      const gate = evaluateGate(request.inputs, request.config);
      console.log(json ? JSON.stringify(gate) : gateText(gate, request.inputs.map(input => input.selector)));
      diagnostics(gate.diagnostics);
      gate.audits.forEach((entry, index) => {
        if (entry.ok) diagnostics(entry.warnings, "inputs[" + index + "].");
      });
      return gate.exitCode;
    }
  }
}

try {
  process.exitCode = run();
} catch (error) {
  const message = error instanceof Error ? error.message : "Command failed.";
  const code = error instanceof Error && "code" in error ? String(error.code)
    : error instanceof UsageError ? "INVALID_ARGUMENT" : "EXECUTION_ERROR";
  const issues = [{ code, field: "cli", message }];
  if (json) console.log(JSON.stringify({ ok: false, diagnostics: issues }));
  diagnostics(issues);
  process.exitCode = 2;
}
