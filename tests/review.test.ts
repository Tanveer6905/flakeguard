import { describe, expect, it } from "vitest";
import { auditSelector, evaluateGate, healDrift, inputBytes, triageReport } from "../src/core/index.js";

const css = (value: string) => ({ kind: "css", value } as const);
const audit = (html: string, query = "button") => auditSelector({ html, selector: css(query) });
const xml = (content: string) => triageReport({ content, format: "junit-xml" });
const json = (content: string) => triageReport({ content, format: "playwright-json" });
const rejected = (code: string) => ({ ok: false, diagnostics: [{ code }] });
const complex = rejected("INPUT_TOO_COMPLEX");

describe("untrusted inputs", () => {
  it("enforces UTF-8 byte limits before parsing either snapshot, selector or report", () => {
    const exact = "<button>" + "é".repeat((inputBytes.html - 8) / 2);
    const large = rejected("INPUT_TOO_LARGE");
    expect(audit(exact)).toMatchObject({ ok: true });
    expect(audit(exact + "a")).toMatchObject(large);
    expect(healDrift({ html: "<button>", updatedHtml: exact + "a", selector: css("button") })).toMatchObject(large);
    expect(audit("<button>", "é".repeat(2049))).toMatchObject(large);
    const report = " ".repeat(inputBytes.report + 1);
    expect(json(report)).toMatchObject(large);
    expect(xml(report)).toMatchObject(large);
  });

  it("bounds tree traversal, diagnostic floods and candidate enumeration", () => {
    expect(audit("<div>".repeat(257))).toMatchObject(complex);
    expect(audit("<br>".repeat(20001))).toMatchObject(complex);
    expect(audit('<button aria-labelledby="' + "missing ".repeat(1001) + '">')).toMatchObject(complex);
    const tokens = Array.from({ length: 128 }, (_, i) => "c" + i).join(" ");
    expect(audit('<button class=" ' + tokens + ' ">')).toMatchObject({ ok: true });
    expect(audit('<button class="' + tokens + ' another">')).toMatchObject(complex);
    expect(audit('<button id="' + "b".repeat(4097) + '">')).toMatchObject({ value: { outputs: { css: "button" } } });
  });

  it("bounds expanded ARIA references independently of snapshot bytes", () => {
    const label = '<span id="n">' + "x".repeat(4096) + "</span>";
    expect(audit(label + '<button aria-labelledby="' + "n ".repeat(1025) + '">')).toMatchObject(complex);
  });

  it("bounds XML and JSON depth, record counts and repeated suite context", () => {
    expect(xml("<testsuite>".repeat(129) + "</testsuite>".repeat(129))).toMatchObject(complex);
    expect(json('{"suites":[' + '{"specs":[],"suites":['.repeat(129) + "]}".repeat(130))).toMatchObject(complex);
    expect(xml("<testsuite>" + '<testcase name="x"/>'.repeat(10001) + "</testsuite>")).toMatchObject(complex);
    expect(xml('<testsuite name="' + "a".repeat(16384) + '">' +
      '<testcase name="x"/>'.repeat(1024) + "</testsuite>")).toMatchObject(complex);
    expect(json(JSON.stringify({ suites: [{ specs: [{ title: "x", tests: [
      { results: Array(25001).fill({}) }, { results: Array(25000).fill({}) },
    ] }] }] }))).toMatchObject(complex);
  });

  it("keeps repeated JUnit retry markers in order and rejects contradictory order", () => {
    const retries = "<flakyError/><flakyFailure/>".repeat(1000);
    const result = xml('<testsuite><testcase name="recover">' + retries +
      '</testcase><testcase name="conflict"><rerunError/><failure/></testcase></testsuite>');
    if (!result.ok) throw new Error(result.diagnostics[0].message);
    const [recovered, conflict] = result.value.tests;
    expect(recovered.outcome).toBe("flaky");
    expect(recovered.attempts).toHaveLength(2001);
    expect(recovered.attempts.slice(-3).map(a => a.sourceStatus)).toEqual(["flakyError", "flakyFailure", "passed"]);
    expect(conflict.outcome).toBe("unknown");
  });

  it("treats prototype-like keys as report data and rejects DTDs", () => {
    expect(json('{"__proto__":{"suites":[]},"constructor":{}}')).toMatchObject(rejected("INVALID_REPORT"));
    expect(json('{"__proto__":{"flakeguard":true},"suites":[]}')).toMatchObject({ ok: true, value: { total: 0 } });
    expect(Object.hasOwn(Object.prototype, "flakeguard")).toBe(false);
    expect(xml("<!DOCTYPE testsuite><testsuite/>")).toMatchObject(rejected("PARSE_ERROR"));
  });
});

describe("selector and gate integrity", () => {
  it("rejects inherited policy and sparse batches instead of passing an unchecked gate", () => {
    const input = { html: "<button>", selector: css("button") };
    expect(evaluateGate([input]).exitCode).toBe(1);
    expect(evaluateGate([input], Object.create({ minScore: 1 })).exitCode).toBe(2);
    expect(evaluateGate(new Array(1)).exitCode).toBe(2);
  });

  it("rejects malformed unquoted equality selectors without rejecting literals or escapes", () => {
    const html = '<button id="go" title="foo/bar">';
    const gate = (value: string) => evaluateGate([{ html, selector: css(value) }]);
    expect(gate("#go[title=foo/bar]")).toMatchObject({ exitCode: 2, diagnostics: [{ code: "INVALID_SELECTOR" }] });
    expect(gate('#go[title="foo/bar"]').exitCode).toBe(0);
    expect(gate("#go[title=foo\\/bar]").exitCode).toBe(0);
  });

  it("distinguishes HTML CSS type comparisons from XPath and custom attributes", () => {
    const html = '<form><div><button type="SUBMIT" data-kind="A"></button><button type="submit" data-kind="a"></button></div></form>';
    expect(audit(html, "form button[type=submit]")).toMatchObject({ value: { matchCount: 2 } });
    expect(audit(html, "form > button")).toMatchObject({ value: { matchCount: 0 } });
    expect(audit(html, "form [data-kind=a]")).toMatchObject({ value: { matchCount: 1 } });
    expect(auditSelector({ html, selector: { kind: "xpath", value: "//button[@type='submit']" } }))
      .toMatchObject({ value: { matchCount: 1 } });
  });

  it("does not use ambiguous ID references to verify a different control", () => {
    const updatedHtml = '<span id="a">Pay</span><span id="a">Cancel</span><button aria-labelledby="a">Cancel</button>';
    expect(healDrift({ selector: css("#old"), html: '<button id="old">Pay</button>', updatedHtml }))
      .toMatchObject({ value: { status: "insufficient", verified: null }, warnings: [{ code: "DUPLICATE_ID" }] });
    expect(auditSelector({ html: '<label for="x">Pay</label><input id="x"><input id="x">',
      selector: { kind: "label", value: "Pay" } })).toMatchObject({ value: { matchCount: 0 } });
  });

  it("withholds ID points if the old or new snapshot repeats the ID", () => {
    const single = '<input id="x" placeholder="Search">';
    const duplicate = single + '<input id="x" placeholder="Find">';
    for (const [html, updatedHtml] of [[single, duplicate], [duplicate, single]]) {
      const result = healDrift({ html, updatedHtml, selector: css('[placeholder="Search"]') });
      if (!result.ok) throw new Error(result.diagnostics[0].message);
      expect(result.value.candidates[0].identityScore).toBe(30);
      expect(result.value.verified).toBeNull();
    }
  });
});
