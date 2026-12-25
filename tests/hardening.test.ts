import { describe, expect, it } from "vitest";
import { auditSelector, healDrift, triageReport, type Result } from "../src/core/index.js";

function value<T>(result: Result<T>) {
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.value;
}

const css = (html: string, query: string) => auditSelector({ html, selector: { kind: "css", value: query } });
const xpath = (html: string, query: string) => auditSelector({ html, selector: { kind: "xpath", value: query } });
const junit = (content: string) => triageReport({ format: "junit-xml", content });
const playwright = (data: unknown) => triageReport({ format: "playwright-json", content: JSON.stringify(data) });
const report = (tests: unknown[]) => ({ suites: [{ specs: [{ title: "Search", tests }] }] });

describe("snapshot stress cases", () => {
  const html = '<buy-now data-testid="O&#39;Reilly &quot;Go&quot; \\東京🚀&#8203;">Buy</buy-now>';
  const key = "O'Reilly \"Go\" \\東京🚀\u200b";
  it("round-trips CSS, backslashes, both quotes, Unicode and a zero-width space", () => {
    const result = value(auditSelector({ html, selector: { kind: "testId", value: key } }));
    const query = result.outputs.css;
    if (typeof query !== "string") throw new Error(query.unsupported);
    expect(value(css(html, query))).toMatchObject({ matchCount: 1, score: 100 });
    expect(result.outputs.playwrightTs).toBe("page.locator(" + JSON.stringify(query) + ")");
    expect(result.outputs.seleniumJava).toBe("By.cssSelector(" + JSON.stringify(query) + ")");
    expect(value(css(html, query.replace("\u200b", ""))).matchCount).toBe(0);
    const escaped = value(css('<buy-now id="🚀:go\\x"></buy-now>', "buy-now")).outputs.css;
    expect(escaped).toMatch(/^#/);
    expect(value(css('<buy-now id="🚀:go\\x"></buy-now>', String(escaped))).matchCount).toBe(1);
  });

  it("accepts exact XPath concat literals for attributes with both quote styles", () => {
    const selector = "//buy-now[@data-testid=concat('O', \"'\", 'Reilly \"Go\" \\東京🚀\u200b')]";
    expect(value(xpath(html, selector))).toMatchObject({ matchCount: 1, score: 100 });
    expect(value(xpath('<b title="a],b"/>', "//b[@title = concat( 'a]', ',', 'b' )][1]")).matchCount).toBe(1);
  });

  it("rejects nonliteral or malformed XPath functions", () => {
    for (const expression of ["concat('only')", "concat('a',)", "concat('a',@id)", "concat('a','b'", "string(@id)"]) {
      expect(xpath(html, "//buy-now[@title=" + expression + "]").ok).toBe(false);
    }
  });

  it("matches Chromium's CSS name folding for SVG in an HTML snapshot", () => {
    const svg = '<color-chip><svg viewBox="0 0 16 16"><defs><linearGradient id="paint"/></defs></svg></color-chip>';
    expect(value(css(svg, 'COLOR-CHIP svg[viewBox="0 0 16 16"] linearGradient')).matchCount).toBe(1);
    expect(value(css(svg, 'svg[viewbox="0 0 16 16"]')).matchCount).toBe(1);
    expect(value(css(svg, "lineargradient")).matchCount).toBe(1);
    expect(value(css(svg, "#paint")).outputs.css).toBe("#paint");
  });

  it("handles deep valid trees, rejects excessive depth and recovers usable fragments", () => {
    const nested = "<section>".repeat(240) + html + "</section>".repeat(240);
    expect(value(css(nested, "section buy-now")).matchCount).toBe(1);
    expect(css("<div>".repeat(270) + html, "buy-now")).toMatchObject({ ok: false, diagnostics: [{ code: "INPUT_TOO_COMPLEX" }] });
    const recovered = css('<main><button id="buy">Buy</button><div title="unfinished', "#buy");
    expect(recovered).toMatchObject({ ok: true, value: { matchCount: 1 }, warnings: [{ code: "HTML_RECOVERY" }] });
    expect(css('<div title="unfinished', "div")).toMatchObject({ ok: false, diagnostics: [{ code: "INVALID_HTML" }] });
    expect(value(healDrift({ html: '<button id="buy">支払う</button>', selector: { kind: "css", value: "#buy" },
      updatedHtml: '<main><button data-testid="pay">支払う' })).status).toBe("healed");
  });
});

describe("report stress cases", () => {
  it("walks nested testsuites and preserves CDATA, cause, stack and source order", () => {
    const xml = '<testsuites name="CI"><testsuites name="unit"><testsuite name="cart"><testcase name="buy">' +
      '<failure><![CDATA[expected <A> & <B>]]><stackTrace><![CDATA[AssertionError: expected > 0]]></stackTrace></failure>' +
      '</testcase></testsuite></testsuites><testsuite><testcase name="next"/></testsuite></testsuites>';
    const result = value(junit(xml));
    expect(result.tests.map(t => t.title)).toEqual(["buy", "next"]);
    expect(result.tests[0].identity[0]).toEqual(["CI", "unit", "cart"]);
    expect(result.tests[0].attempts[0].errors).toEqual(["expected <A> & <B>", "AssertionError: expected > 0"]);
    expect(result.tests[0].cause?.category).toBe("assertion");
  });

  it("handles terminal colors in JUnit failure attributes and CDATA while still rejecting bad XML", () => {
    const message = "waiting for \x1b[1;31mlocator\x1b[0m";
    const xml = '<testsuite><testcase name="buy"><failure message="\x1b[33mTimeout\x1b[m"><![CDATA[' +
      message + "]]></failure></testcase></testsuite>";
    const attempt = value(junit(xml)).tests[0].attempts[0];
    expect(attempt.errors).toEqual(["Timeout", "waiting for locator"]);
    expect(attempt.cause?.category).toBe("selector");
    expect(junit(xml.replace(message, "bad\x01content"))).toMatchObject({ ok: false, diagnostics: [{ code: "PARSE_ERROR" }] });
  });

  it("normalizes Playwright color fragments before cause matching", () => {
    const data = report([{ results: [{ status: "failed", error: { message: "waiting for \x1b[32mlocator\x1b[0m" } }] }]);
    const test = value(playwright(data)).tests[0];
    expect(test.cause?.category).toBe("selector");
    expect(test.attempts[0].errors).toEqual(["waiting for locator"]);
  });

  it("keeps sparse Playwright records and rejects unexpected collection shapes", () => {
    const data = value(playwright(report([{}, { results: [{}] }, { results: [{ status: "passed" }] }])));
    expect(data.counts).toMatchObject({ unknown: 2, passed: 1 });
    expect(data.tests[2].attempts[0]).toMatchObject({ durationMs: null, errors: [] });
    for (const malformed of [{ suites: [null] }, { suites: [{ specs: {} }] }, report([[]]), report([{ results: "failed" }]),
      report([{ results: [{ status: "failed", errors: [1] }] }]), { suites: [], errors: {} }]) {
      expect(playwright(malformed)).toMatchObject({ ok: false, diagnostics: [{ code: "INVALID_REPORT" }] });
    }
  });
});
