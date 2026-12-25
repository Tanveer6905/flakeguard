import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { auditSelector, inputBytes, triageReport } from "../src/core/index.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const entry = manifest.bin.flakeguard;
const before = "fixtures/checkout.before.html";
const after = "fixtures/checkout.after.html";
const snapshot = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

function run(args: string[], input = "") {
  const result = spawnSync(process.execPath, [entry, ...args], {
    cwd: root, input, encoding: "utf8", timeout: 10000,
  });
  if (result.error) throw result.error;
  expect(result.signal).toBeNull();
  return result;
}

describe("compiled flakeguard executable", () => {
  it("exposes the npm bin and usage", () => {
    expect(snapshot(entry).startsWith("#!/usr/bin/env node")).toBe(true);
    const help = run(["--help"]);
    expect(help.status).toBe(0);
    for (const command of ["audit", "triage", "gate"]) expect(help.stdout).toContain("flakeguard " + command);
  });

  it("prints selector health, factors and copyable locators", () => {
    const { status, stdout, stderr } = run(["audit", "--html", after, "--kind", "role",
      "--selector", "button", "--name", "Pay now"]);
    expect(status).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("score 95/100  matches 1");
    expect(stdout).toContain("+10 1 matching elements");
    expect(stdout).toContain('[data-testid="pay"]');
    expect(stdout).toContain("page.locator(");
    expect(stdout).toContain("By.cssSelector(");
  });

  it("matches core JSON when a unique old XPath now points to a different element", () => {
    const path = "/html/body/main/div[2]/button";
    const { status, stdout, stderr } = run(["audit", "--html", before, "--selector", path,
      "--updated-html", after, "--json"]);
    expect(status).toBe(0);
    expect(stderr).toBe("");
    const output = JSON.parse(stdout);
    expect(output).toEqual(auditSelector({
      html: snapshot(before), updatedHtml: snapshot(after), selector: { kind: "xpath", value: path },
    }));
    expect(output.value).toMatchObject({ status: "healed", verified: { score: 100 } });
  });

  it("withholds a repair when stdin supplies two equally likely targets", () => {
    const result = run(["audit", "--selector", ".pay_a71cf", "--html", before, "--updated-html", "-"],
      "<button>Pay now</button><button>Pay&nbsp;now</button>");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("ambiguous");
    expect(result.stdout).toContain("No verified repair.");
    expect(result.stdout).not.toContain("page.locator");
  });

  it.each([
    ["playwright-json", "fixtures/playwright.json"],
    ["junit-xml", "fixtures/junit.xml"],
  ] as const)("returns the full %s summary without failing for unresolved tests", (format, path) => {
    const result = run(["triage", "--report", path, "--format", format, "--json"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    const output = JSON.parse(result.stdout);
    expect(output).toEqual(triageReport({ format, content: snapshot(path) }));
    expect(output.value.counts).toMatchObject({ flaky: 1, unresolved: 1 });
  });

  it("prints attempt history and cause hints from stdin", () => {
    const result = run(["triage", "--report", "-", "--format", "junit-xml"], snapshot("fixtures/junit.xml"));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("total 4");
    expect(result.stdout).toContain("flaky  submit order");
    expect(result.stdout).toContain("hint assertion");
    expect(result.stdout).toContain("#1 flakyFailure");
    expect(result.stdout).toContain("#2 passed  125 ms");
  });

  it("keeps warning diagnostics off JSON stdout for an empty suite", () => {
    const result = run(["triage", "--report", "-", "--format", "playwright-json", "--json"], '{"suites":[]}');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).value.total).toBe(0);
    expect(result.stderr).toContain("NO_TESTS");
  });
});

describe("gate exit policy", () => {
  const page = '<input placeholder="Find" title="Search">';
  const gate = ["gate", "--html", "-", "--selector"];
  it("passes at the inclusive default and rejects the score immediately below it", () => {
    const pass = run([...gate, '[placeholder="Find"]'], page);
    expect(pass.status).toBe(0);
    expect(pass.stdout).toContain("Gate PASS");
    const fail = run([...gate, '[title="Search"]'], page);
    expect(fail.status).toBe(1);
    expect(fail.stdout).toContain("Gate FAIL");
    expect(fail.stdout).toContain("minimum 70");
    expect(fail.stdout).toContain("score 69/100  matches 1");
    expect(run([...gate, '[title="Search"]', "--min-score", "69"], page).status).toBe(0);
  });

  it("rejects both duplicate and absent matches even at a zero threshold", () => {
    const result = run([...gate, "input", "--selector", "button", "--min-score", "0", "--json"], page + page);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("inputs[1].selector");
    expect(JSON.parse(result.stdout)).toMatchObject({
      exitCode: 1, minScore: 0, audits: [{ value: { matchCount: 2 } }, { value: { matchCount: 0 } }],
    });
  });

  it("pairs snapshots by order and preserves input errors over policy failures", () => {
    const result = run(["gate", "--html", before, "--selector", ".pay_a71cf",
      "--html", before, "--selector", "[", "--html", after, "--selector", '[data-testid="pay"]', "--json"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("INVALID_SELECTOR inputs[1].selector");
    expect(JSON.parse(result.stdout)).toMatchObject({
      exitCode: 2, audits: [{ value: { score: 15 } }, { ok: false }, { value: { score: 100 } }],
    });
  });
});

describe("invalid CLI inputs", () => {
  it("reports conflicting flags, absent values and missing paths without leaking stacks", () => {
    for (const args of [
      ["audit", "--html", before, "--selector", "button", "--kind", "css", "--name", "Buy"],
      ["gate", "--html", before, "--selector", "button", "--min-score", "50", "--min-score", "90"],
      ["triage", "--format", "junit-xml", "--format", "playwright-json", "--report", "-"],
      ["audit", "--html", before, "--selector"],
      ["triage", "--format", "junit-xml", "--report", "fixtures/missing report.xml"],
      ["audit", "--html", "-", "--selector", "button", "--updated-html", "-"],
    ]) {
      const result = run([args[0], "--json", ...args.slice(1)]);
      expect(result.status).toBe(2);
      expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, diagnostics: [{ message: expect.any(String) }] });
      expect(result.stderr).not.toMatch(/\n\s*at |node:internal/);
    }
  });

  it("keeps CRLF stdin, equals flags and gate exit codes consistent", () => {
    const stdin = '\uFEFF<main>\r\n<button data-testid="pay">Pay</button>\r\n</main>';
    for (const [selector, expected] of [['[data-testid="pay"]', 0], ["button", 1], ["[", 2]] as const) {
      const result = run(["gate", "--html=-", "--selector=" + selector, "--json"], stdin);
      expect(result.status).toBe(expected);
      expect(JSON.parse(result.stdout).exitCode).toBe(expected);
      expect(result.stderr).not.toMatch(/\n\s*at |node:internal/);
    }
  });

  it("prints clean diagnostics for colorized JUnit CDATA on CRLF stdin", () => {
    const xml = '<testsuite>\r\n<testcase name="buy"><failure><![CDATA[\x1b[31mTimeout\x1b[0m]]></failure></testcase>\r\n</testsuite>';
    const result = run(["triage", "--format=junit-xml", "--report=-"], xml);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("hint timeout");
    expect(result.stdout).not.toMatch(/\x1b|\[31m|\[0m/);
  });

  it("rejects oversized files, stdin and cumulative gate input without truncation", () => {
    const directory = mkdtempSync(join(tmpdir(), "flakeguard-"));
    const file = join(directory, "test.html");
    const data = "<button>".padEnd(inputBytes.html);
    const args = ["audit", "--json", "--selector", "button", "--html"];
    try {
      writeFileSync(file, data + "x");
      for (const result of [run([...args, file]), run([...args, "-"], data + "x")]) {
        expect(result.status).toBe(2);
        expect(JSON.parse(result.stdout).diagnostics[0].message).toContain("2048 KiB");
      }
      writeFileSync(file, data);
      const batch = run(["gate", ...Array(9).fill(["--html", file, "--selector", "button"]).flat()]);
      expect(batch.status).toBe(2);
      expect(batch.stderr).toContain("batch limit");
    } finally {
      unlinkSync(file);
      rmdirSync(directory);
    }
  });

  it("rejects directories with a portable diagnostic", () => {
    const result = run(["audit", "--html", "fixtures", "--selector", "button", "--json"]);
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout).diagnostics[0].message).toContain("regular file");
    expect(result.stderr).not.toContain("    at ");
  });

  it.each([
    [["triage", "--format", "playwright-json", "--report", "-"], "{", "PARSE_ERROR"],
    [["triage", "--format", "junit-xml", "--report", "-"], "<testsuite>", "PARSE_ERROR"],
    [["triage", "--format", "junit-xml", "--report", "-"], "", "EMPTY_INPUT"],
    [["audit", "--html", before, "--selector", "button["], "", "INVALID_SELECTOR"],
    [["gate", "--html", before, "--selector", "button", "--min-score", "101"], "", "INVALID_CONFIG"],
    [["gate", "--html", before, "--selector", "button", "--min-score", "1.5"], "", "INVALID_ARGUMENT"],
    [["audit", "--html", "fixtures/missing.html", "--selector", "button"], "", "ENOENT"],
  ] as const)("returns JSON diagnostics and exit 2 for %j", (args, input, code) => {
    const result = run([...args, "--json"], input);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(code);
    expect(JSON.parse(result.stdout).diagnostics[0].code).toBe(code);
    expect(result.stderr).not.toContain("    at ");
  });

  it.each([
    ["bad-command"], ["gate"], ["gate", "--html", before, "--selector", "button", "--updated-html", after],
    ["audit", "--html", before, "--selector", "button", "--selector", "input"],
    ["audit", "--html", "-", "--updated-html", "-", "--selector", "button"],
    ["audit", "--html", before, "--kind", "role", "--selector", "button"],
    ["triage", "--format", "csv", "--report", "-"],
    ["gate", "--html", before, "--html", after, "--selector", "button"],
    ["gate", "--html", before, "--selector", "button", "--min-scor", "80"],
  ])("rejects invalid command arguments for %s", (...args) => {
    const result = run(args);
    expect(result.status).toBe(2);
    expect(result.stderr.trim()).not.toBe("");
    expect(result.stdout).toBe("");
  });
});
