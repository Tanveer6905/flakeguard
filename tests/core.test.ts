import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  auditSelector, evaluateGate, healDrift, triageReport,
  type Locator, type Result,
} from "../src/core/index.js";

const fixture = (name: string) => readFileSync(new URL("../fixtures/" + name, import.meta.url), "utf8");
const before = fixture("checkout.before.html");
const after = fixture("checkout.after.html");
const css = (value: string): Locator => ({ kind: "css", value });
const xpath = (value: string): Locator => ({ kind: "xpath", value });
const pay: Locator = { kind: "role", role: "button", name: "Pay now" };
const positional = xpath("/html/body/main/div[2]/button");

function success<T>(result: Result<T>) {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result;
}
const audit = (html: string, selector: Locator) => success(auditSelector({ html, selector })).value;
const heal = (html: string, updatedHtml: string, selector: Locator) =>
  success(healDrift({ html, updatedHtml, selector })).value;

describe("selector stability and evaluation", () => {
  const html = '<button data-testid="pay" id="submit" name="payment" aria-label="Pay now" '
    + 'role="button" placeholder="Pay" title="Submit" class="btn pay_a71cf">Pay now</button>';

  it.each([
    ['[data-testid="pay"]', 100], ['[role="button"][aria-label="Pay now"]', 95],
    ['[aria-label="Pay now"]', 85], ["#submit", 80], ['[name="payment"]', 75],
    ['[placeholder="Pay"]', 70], ['[title="Submit"]', 69], ['[role="button"]', 55],
    [".btn", 45], ["button", 30], [".pay_a71cf", 15],
  ] as const)("scores %s at %i with one base", (selector, expected) => {
    const result = audit(html, css(selector));
    expect(result).toMatchObject({ score: expected, matchCount: 1 });
    expect(result.factors.reduce((sum, f) => sum + f.points, 0)).toBe(expected);
  });

  it("orders equivalent test ID, generated class and positional locators", () => {
    const snapshot = before.replace("<button", '<button data-testid="pay"');
    const results = [css('[data-testid="pay"]'), css(".pay_a71cf"), positional].map(s => audit(snapshot, s));
    expect(results.map(r => r.score)).toEqual([100, 15, 2]);
    expect(results[2].factors.map(f => f.points)).toEqual([20, -5, -15, -8, 10]);
    expect(audit(snapshot, xpath('//button[@data-testid="pay"]')).score).toBe(100);
  });

  it("penalizes dynamic ancestors once and does not promote their base", () => {
    const page = '<div id="auto_123456"><button class="btn_f01ba"></button></div>';
    const result = audit(page, css("#auto_123456 > .btn_f01ba"));
    expect(result.factors.map(f => f.points)).toEqual([35, -30, -2, 10]);
    expect(audit(page, css("#auto_123456 > button")).score).toBe(0);
    expect(audit(page, css("div > button:nth-child(1)")).score).toBe(13);
    expect(audit(page, css("main section article div div div div button")).factors.map(f => f.points))
      .toEqual([20, -10, -40, 30]);
  });

  it("distinguishes absent, blank, unique and duplicate attributes", () => {
    const one = '<input data-testid="a"><input title="">';
    expect(audit(one, css('[title=""]'))).toMatchObject({ score: 30, matchCount: 1 });
    expect(audit(one, css('[data-testid="b"]'))).toMatchObject({ score: 50, matchCount: 0 });
    const duplicate = audit(one + one, { kind: "testId", value: "a" });
    expect(duplicate).toMatchObject({ score: 60, matchCount: 2 });
    expect(duplicate.outputs.css).toHaveProperty("unsupported");
  });

  it("applies XPath positions per parent and in predicate order", () => {
    const page = '<div><i></i><b></b><b id="x"></b></div><div><b></b></div>';
    expect(audit(page, xpath("//div/b[1]")).matchCount).toBe(2);
    expect(audit(page, xpath('//b[1][@id="x"]')).matchCount).toBe(0);
    expect(audit(page, xpath('//b[@id="x"][1]')).matchCount).toBe(1);
    expect(audit(page, css("div b:nth-child(1)")).matchCount).toBe(1);
  });

  it("resolves semantic names in priority order with normalized whitespace", () => {
    const page = '<p id="a"> Pay </p><p id="b">now</p><button aria-labelledby="a b" aria-label="Ignore">Go</button>';
    expect(audit(page, pay)).toMatchObject({ score: 95, matchCount: 1 });
    expect(audit(after, pay).matchCount).toBe(1);
    expect(audit('<button>Pay\n<script>ignored</script>\u00a0now</button>', pay).matchCount).toBe(1);
    expect(audit('<button aria-label="Pay&nbsp;now"></button>', css('[aria-label="Pay now"]')).matchCount).toBe(0);
    expect(audit('<button>pay now</button>', pay).matchCount).toBe(0);
  });

  it("associates wrapping and explicit labels and reports unresolved references", () => {
    const page = '<label for="a">Email&nbsp;address</label><input id="a" aria-labelledby="absent">'
      + '<label>Email \n address<input></label>';
    const result = success(auditSelector({ html: page, selector: { kind: "label", value: "Email address" } }));
    expect(result.value).toMatchObject({ score: 50, matchCount: 2 });
    expect(result.warnings.map(w => w.code)).toContain("UNRESOLVED_REFERENCE");
    expect(audit(page, { kind: "role", role: "textbox", name: "Email address" }).matchCount).toBe(2);
  });

  it("keeps scripts, shadow templates and frame documents inert", () => {
    const page = '<template shadowrootmode="open"><button>Pay now</button></template>'
      + '<iframe srcdoc="<button>Pay now</button>"></iframe><script>throw Error()</script>';
    const result = success(auditSelector({ html: page, selector: pay }));
    expect(result.value.matchCount).toBe(0);
    expect(result.warnings.map(w => w.code)).toContain("LIGHT_DOM_ONLY");
  });

  it("warns on recoverable HTML and rejects unusable snapshots", () => {
    const recovered = success(auditSelector({ html: '<input id="x" id="y">', selector: css("#x") }));
    expect(recovered.value.matchCount).toBe(1);
    expect(recovered.warnings[0].code).toBe("HTML_RECOVERY");
    for (const bad of [" ", "just text", "<!--empty-->"]) {
      expect(auditSelector({ html: bad, selector: pay }).ok).toBe(false);
    }
  });

  it.each([
    [css("button["), "INVALID_SELECTOR"], [css("button,div"), "UNSUPPORTED_SELECTOR"],
    [css("[data-testid=]"), "INVALID_SELECTOR"], [css("#1btn"), "INVALID_SELECTOR"],
    [css("main >>> button"), "UNSUPPORTED_SELECTOR"],
    [xpath("//button[0]"), "INVALID_SELECTOR"], [xpath("//button[text()]"), "UNSUPPORTED_SELECTOR"],
    [css("button:has(span)"), "UNSUPPORTED_SELECTOR"],
  ] as const)("rejects invalid or unsupported queries %j", (selector, code) => {
    expect(auditSelector({ html, selector })).toMatchObject({ ok: false, diagnostics: [{ code }] });
  });

  it("verifies escaped attribute and identifier output and wraps CSS for both languages", () => {
    const escaped = audit('<button data-testid="pay &quot;x&quot; \\ now">Pay now</button>', pay);
    const query = escaped.outputs.css;
    if (typeof query !== "string") throw Error("Missing CSS");
    expect(query).toContain("data-testid");
    expect(audit('<button data-testid="pay &quot;x&quot; \\ now">Pay now</button>', css(query)).matchCount).toBe(1);
    expect(escaped.outputs.playwrightTs).toBe("page.locator(" + JSON.stringify(query) + ")");
    expect(escaped.outputs.seleniumJava).toBe('By.cssSelector(' + JSON.stringify(query) + ')');
    const byId = audit('<button id="1:go">Pay now</button>', pay).outputs.css;
    expect(byId).toBe("#\\31 \\3a go");
  });

  it("preserves selector-like data inside quotes and treats custom attributes as generic", () => {
    const page = '<button role-name="x" associated-label="y" title="#1 >>> ok">Go</button>';
    expect(audit(page, css('[title="#1 >>> ok"]')).score).toBe(69);
    expect(audit(page, css('[role-name="x"][associated-label="y"]')).score).toBe(30);
    expect(audit(page, css("button:nth-child( 1 )")).matchCount).toBe(1);
  });

  it("excludes hidden inputs and non-controls from label association", () => {
    const page = '<label>Find<input type="hidden"><input id="query"></label>'
      + '<label for="other">Find</label><div id="other"></div>';
    expect(audit(page, { kind: "label", value: "Find" }).outputs.css).toBe("#query");
  });

  it.each(["checkout_aa12b", "item-123456", "550e8400-e29b-41d4-a716-446655440000"])(
    "excludes unstable identifiers from healing evidence for %s", id => {
      const page = '<button data-testid="' + id + '">Pay</button>';
      const locator: Locator = { kind: "testId", value: id };
      expect(audit(page, locator).score).toBe(70);
      expect(heal(page, page.replace("Pay", "Cancel"), locator).status).toBe("insufficient");
    });
});

describe("drift healing", () => {
  it("heals a unique XPath that now points to Cancel, without changing the original audit", () => {
    const input = { html: before, updatedHtml: after, selector: positional };
    const result = success(auditSelector(input)).value;
    expect(result).toMatchObject({
      status: "healed", updatedMatchCount: 1, original: { score: 2 },
      verified: { score: 100, matchCount: 1, outputs: { css: '[data-testid="pay"]' } },
    });
    expect(result.candidates[0].identityScore).toBe(55);
    for (let i = 0; i < 10; i++) expect(success(healDrift(input)).value).toEqual(result);
  });

  it("uses ancestor evidence for otherwise identical labels", () => {
    const result = heal(fixture("profile.before.html"), fixture("profile.after.html"), css("#old"));
    expect(result.candidates.slice(0, 2).map(c => c.identityScore)).toEqual([90, 75]);
    expect(result.verified?.outputs.css).toBe("#new");
    expect(result.candidates[0].locators.map(c => c.outputs.css)).toContain('[data-testid="profile"] [name="email"]');
    expect(result.candidates.slice(1).every(c => !c.locators.length)).toBe(true);
  });

  it("accepts an exact ten-point lead and withholds tied repairs", () => {
    const old = "<button>Pay now</button>";
    const other = '<span role="button" aria-label="Pay now"></span>';
    const unique = heal(old, old + other, css("button"));
    expect(unique.status).toBe("unchanged");
    expect(unique.candidates.slice(0, 2).map(c => c.identityScore)).toEqual([55, 45]);
    const tied = heal(old, old + "<button>Pay&nbsp;now</button>", xpath("//button[1]"));
    expect(tied).toMatchObject({ status: "ambiguous", verified: null });
    expect(tied.candidates.every(c => !c.locators.length)).toBe(true);
  });

  it("withholds a repair below 55 points or with only a five-point lead", () => {
    const original = '<input name="q" placeholder="Find" aria-label="Search">';
    const runnerUp = '<textarea name="q" placeholder="Find"></textarea>';
    const weak = heal(original, runnerUp, css("input"));
    expect(weak.candidates[0].identityScore).toBe(50);
    expect(weak).toMatchObject({ status: "insufficient", verified: null });
    const close = heal(original, '<input aria-label="Search">' + runnerUp, css("input"));
    expect(close.candidates.slice(0, 2).map(t => t.identityScore)).toEqual([55, 50]);
    expect(close).toMatchObject({ status: "ambiguous", verified: null });
  });

  it("refuses weak evidence, conflicting roles and test IDs, and nonunique originals", () => {
    const old = '<button data-testid="x">Pay now</button>';
    for (const page of ['<a href="/" data-testid="x">Pay now</a>', '<button data-testid="y">Pay now</button>',
      "<button>Cancel</button>", "<button>Pay now</button><button>Cancel</button>"]) {
      expect(heal(old, page, css('[data-testid="x"]')))
        .toMatchObject({ status: "insufficient", verified: null });
    }
    expect(heal(old + old, after, pay)).toMatchObject({ status: "invalid-original", candidates: [], verified: null });
    expect(heal(before, after, css(".absent")).status).toBe("invalid-original");
  });
});

describe("gate policy", () => {
  const html = '<input placeholder="Find" title="Search">';
  const pass = { html, selector: css('[placeholder="Find"]') };
  const fail = { html, selector: css('[title="Search"]') };
  it("enforces the inclusive threshold, uniqueness and input-error precedence", () => {
    expect(evaluateGate([pass]).exitCode).toBe(0);
    expect(evaluateGate([fail]).exitCode).toBe(1);
    expect(evaluateGate([fail], { minScore: 69 }).exitCode).toBe(0);
    expect(evaluateGate([{ ...pass, html: html + html }], { minScore: 0 }).exitCode).toBe(1);
    expect(evaluateGate([{ html, selector: css("button") }], { minScore: 0 }).exitCode).toBe(1);
    const mixed = evaluateGate([fail, { html, selector: css("[") }, fail]);
    expect(mixed.exitCode).toBe(2);
    expect(mixed.audits).toHaveLength(3);
    expect(evaluateGate([]).exitCode).toBe(2);
  });
  it.each([-1, 0.5, 101, NaN])("rejects invalid threshold %s", minScore => {
    expect(evaluateGate([pass], { minScore }).exitCode).toBe(2);
  });
  it("rejects unknown configuration keys even if the threshold is valid", () => {
    const config = { minScore: 0, ignoreDuplicates: true };
    expect(evaluateGate([pass], config).exitCode).toBe(2);
  });
});

const playwright = (content: string) => triageReport({ format: "playwright-json", content });
const junit = (content: string) => triageReport({ format: "junit-xml", content });
function report(test: object) {
  return JSON.stringify({ suites: [{ specs: [{ title: "case", tests: [test] }] }] });
}

describe("Playwright report triage", () => {
  it("uses retry order within each project, preserves nested suites and classifies the last failure", () => {
    const { value, warnings } = success(playwright(fixture("playwright.json")));
    expect(warnings).toEqual([]);
    expect(value.total).toBe(3);
    expect(value.counts).toEqual({ passed: 0, flaky: 1, unresolved: 1, skipped: 1, unknown: 0, expectedFailure: 0 });
    const [first, second, third] = value.tests;
    expect(first.attempts.map(a => [a.ordinal, a.state, a.durationMs])).toEqual([[0, "fail", 5000], [1, "pass", 60]]);
    expect(first.cause).toEqual({ category: "selector", evidence: "waiting for locator" });
    expect(first.identity).toContain("chromium");
    expect(second.identity).toContain("firefox");
    expect(second.cause?.category).toBe("network");
    expect(third.identity).toContainEqual(["shop", "profile"]);
    expect(third.cause).toBeNull();
  });

  it.each([
    [{}, "unknown"],
    [{ results: [] }, "unknown"],
    [{ results: [{ status: "interrupted" }] }, "unknown"],
    [{ results: [{ status: "passed" }] }, "passed"],
    [{ results: [{ status: "timedOut" }] }, "unresolved"],
    [{ results: [{ status: "failed" }], expectedStatus: "failed" }, "expectedFailure"],
    [{ results: [{ status: "passed" }], expectedStatus: "failed" }, "unresolved"],
    [{ results: [{ status: "failed", retry: 0 }, { status: "skipped", retry: 1 }] }, "unknown"],
    [{ results: [{ status: "failed", retry: 0 }, { status: "failed", retry: 1 }] }, "unresolved"],
  ] as const)("derives outcomes from %j", (test, outcome) => {
    const result = success(playwright(report(test)));
    expect(result.value.tests[0].outcome).toBe(outcome);
    if (outcome === "unknown") expect(result.warnings[0].code).toBe("UNCERTAIN_OUTCOME");
  });

  it.each([0, 3, undefined, "1", { valueOf: 0, toString: 1 }])("rejects unreliable retry order %j", retry => {
    const results = [{ status: "failed", retry: 0 }, { status: "passed", retry }];
    const { value, warnings } = success(playwright(report({ results, status: "flaky" })));
    expect(value.tests[0].attempts.map(a => a.state)).toEqual(["fail", "pass"]);
    expect(value.counts.unknown).toBe(1);
    expect(warnings.map(w => w.code)).toEqual(["UNCERTAIN_OUTCOME", "STATUS_MISMATCH"]);
  });

  it("keeps negative durations null and warns on unexpected passes and mismatched aggregate status", () => {
    const test = { results: [{ status: "passed", duration: -20 }], expectedStatus: "failed", status: "expected" };
    const result = success(playwright(report(test)));
    expect(result.value.tests[0].attempts[0].durationMs).toBeNull();
    expect(result.warnings.map(w => w.code)).toEqual(["UNEXPECTED_RESULT", "STATUS_MISMATCH"]);
  });

  it("keeps runner errors even without tests", () => {
    const result = success(playwright('{"suites":[],"errors":[{"message":"setup failed"}]}'));
    expect(result.value.runErrors).toEqual(["setup failed"]);
    expect(result.warnings[0].code).toBe("NO_TESTS");
  });
});

describe("JUnit report triage", () => {
  it("distinguishes Surefire recoveries, exhausted retries, skipped and same-title passed records", () => {
    const { value, warnings } = success(junit(fixture("junit.xml")));
    expect(warnings).toEqual([]);
    expect(value.total).toBe(4);
    expect(value.tests.map(t => t.outcome)).toEqual(["flaky", "unresolved", "skipped", "passed"]);
    const [first, second, third, fourth] = value.tests;
    expect(first.attempts.map(a => a.durationMs)).toEqual([null, 125]);
    expect(first.cause?.category).toBe("assertion");
    expect(first.attempts[0].errors).toContain("CheckoutTest.java:20");
    expect(second.attempts[0].cause?.category).toBe("timeout");
    expect(second.cause?.category).toBe("environment");
    expect(third.identity).not.toEqual(fourth.identity);
    expect(fourth.identity).toContain("chromium");
    expect(fourth.attempts[0].durationMs).toBe(1500);
  });

  it.each([
    "<skipped/><failure/>", "<rerunError/>", "<flakyError/><error/>", "<retry/>",
  ])("does not infer a pass from contradictory evidence %s", markers => {
    const result = success(junit('<testsuite><testcase name="T">' + markers + "</testcase></testsuite>"));
    expect(result.value.counts.unknown).toBe(1);
    expect(result.warnings[0].code).toBe("UNCERTAIN_OUTCOME");
  });

  it("treats multiple failures as one attempt and excludes logs", () => {
    const xml = '<testsuite tests="99"><testcase name="X" time="bad"><failure message="A"/>'
      + '<failure><![CDATA[B]]><system-err>network timeout</system-err></failure></testcase></testsuite>';
    const { value } = success(junit(xml));
    expect(value.total).toBe(1);
    expect(value.tests[0].attempts).toMatchObject([{ errors: ["A", "B"], durationMs: null, cause: { category: "unknown" } }]);
  });
});

describe("file encodings and line endings", () => {
  const windowsText = (text: string) => "\uFEFF" + text.replace(/\r?\n/g, "\r\n");

  it.each([
    ["playwright-json", "playwright.json"],
    ["junit-xml", "junit.xml"],
  ] as const)("preserves %s outcomes, identities and errors across BOM and CRLF", (format, file) => {
    const content = fixture(file).replace(/\r\n/g, "\n");
    const expected = success(triageReport({ format, content }));
    expect(triageReport({ format, content: windowsText(content) })).toEqual(expected);
  });

  it("keeps a BOM inside a JSON title and counts CRLF as a single line on parse failure", () => {
    const text = report({ results: [{ status: "passed" }] }).replace('"case"', '"\uFEFFcase"');
    expect(success(playwright(windowsText(text))).value.tests[0].title).toBe("\uFEFFcase");
    expect(playwright(windowsText('{\n  "suites": [],\n  }'))).toMatchObject({
      ok: false, diagnostics: [{ code: "PARSE_ERROR", line: 3, column: 3 }],
    });
  });

  it("preserves the 55-point identity boundary through CRLF, nested text and non-breaking spaces", () => {
    const old = windowsText('<!doctype html>\n<button id="old">Pay\n now</button>');
    const next = windowsText('<!doctype html>\n<button data-testid="pay"><span>Pay&nbsp;\u00a0now</span></button>');
    const result = heal(old, next, css("#old"));
    expect(result.candidates[0].identityScore).toBe(55);
    expect(result.verified?.outputs.css).toBe('[data-testid="pay"]');
    expect(heal(old, next.replace("&nbsp;", "&amp;nbsp;"), css("#old")).status).toBe("insufficient");
  });

  it("does not treat undeclared HTML entities as valid XML", () => {
    expect(junit('<testsuite><testcase name="A&nbsp;B"/></testsuite>')).toMatchObject({
      ok: false, diagnostics: [{ code: "PARSE_ERROR" }],
    });
    expect(success(junit('<testsuite><testcase name="A&#160;B"/></testsuite>')).value.tests[0].title).toBe("A\u00a0B");
  });
});

describe("report input diagnostics", () => {
  it.each([
    ["playwright-json", "  ", "EMPTY_INPUT"],
    ["junit-xml", "", "EMPTY_INPUT"],
    ["playwright-json", '{"suites": [', "PARSE_ERROR"],
    ["playwright-json", "{}", "INVALID_REPORT"],
    ["playwright-json", '{"suites":[{}]}', "INVALID_REPORT"],
    ["playwright-json", '{"suites":[{"specs":[{"title":"","tests":[]}]}]}', "INVALID_REPORT"],
    ["playwright-json", report({ results: {} }), "INVALID_REPORT"],
    ["junit-xml", "<testsuite>", "PARSE_ERROR"],
    ["junit-xml", "<testsuite><testcase></testsuite>", "PARSE_ERROR"],
    ["junit-xml", "<suite/>", "INVALID_REPORT"],
    ["junit-xml", "<testsuite><testcase/></testsuite>", "INVALID_REPORT"],
    ["junit-xml", '<!DOCTYPE testsuite [<!ENTITY t "text">]><testsuite/>', "PARSE_ERROR"],
    ["junit-xml", '<!DOCTYPE testsuite SYSTEM "file:///not-read"><testsuite/>', "PARSE_ERROR"],
  ] as const)("returns diagnostics without a partial summary for %s %s", (format, content, code) => {
    const result = triageReport({ format, content });
    expect(result).toMatchObject({ ok: false, diagnostics: [{ code }] });
    expect(result).not.toHaveProperty("value");
  });

  it("distinguishes valid empty suites from invalid inputs", () => {
    for (const result of [playwright('{"suites":[]}'), junit('<testsuite tests="0"/>')]) {
      const { value, warnings } = success(result);
      expect(value.total).toBe(0);
      expect(Object.values(value.counts).every(count => count === 0)).toBe(true);
      expect(warnings[0].code).toBe("NO_TESTS");
    }
  });
});
