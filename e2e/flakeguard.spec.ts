import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test as base, expect, type Page } from "@playwright/test";
import type { DriftHealingResult, Result, TriageSummary } from "../src/core/index.js";

// Register before navigation so startup failures and errors during later actions both fail the test.
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("console", message => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/");
    await expect(page.getByTestId("audit-tab")).toBeVisible();
    await use(page);
    expect(errors, "Browser console or uncaught page errors").toEqual([]);
  },
});

test("production assets load without browser errors", async ({ page }) => {
  await expect(page.locator('script[type="module"]')).toHaveAttribute("src", /assets\/index-[\w-]+\.js$/);
  await expect(page.getByTestId("audit-tab")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("stability-score")).toBeVisible();
  await expect(page.getByRole("group", { name: "Quick presets" }).getByRole("button")).toHaveCount(4);
});

// Isolate the deliberately injected React fault from the zero-error fixture.
base("hardening: a React lifecycle fault shows a safe, recoverable fallback", async ({ page }) => {
  const uncaught: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => uncaught.push(error.message));
  page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
  await page.goto("/");
  await expect(page.getByTestId("run-audit")).toBeVisible();
  await page.evaluate(() => {
    const observe = ResizeObserver.prototype.observe;
    ResizeObserver.prototype.observe = function () {
      ResizeObserver.prototype.observe = observe;
      throw new Error("synthetic editor failure");
    };
  });
  await page.getByRole("button", { name: "Expand Before HTML" }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("FlakeGuard");
  await expect(alert).not.toContainText("synthetic editor failure");
  await alert.getByRole("button", { name: "Reset workspace" }).click();
  await expect(page.getByTestId("run-audit")).toBeEnabled();
  await expect(page.getByTestId("stability-score")).toBeVisible();
  expect(uncaught).toEqual([]);
  expect(errors.filter(message => !message.includes("synthetic editor failure"))).toEqual([]);
});

test("hardening: narrow layouts keep controls reachable and long reports contained", async ({ page }) => {
  for (const width of [320, 390, 768, 851]) {
    await page.setViewportSize({ width, height: 640 });
    await page.getByTestId("preset-drift").click();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    async function checkLayout() {
      const overflow = await page.evaluate(() => {
        const nodes = document.querySelectorAll("button, input, textarea, select, summary, a");
        return Array.from(nodes).filter(node => {
          const rect = node.getBoundingClientRect();
          return rect.width > 1 && (rect.left < -1 || rect.right > window.innerWidth + 1);
        }).map(node => node.getAttribute("data-testid") ?? node.tagName);
      });
      expect(overflow, "controls at " + width).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth), "page width at " + width).toBeLessThanOrEqual(width);
    }
    await checkLayout();
    await page.getByTestId("score-breakdown-toggle").click();
    await page.getByTestId("copy-selenium").click();
    await page.getByRole("button", { name: "Expand After HTML" }).click();
    await expect(page.getByTestId("after-html-expanded")).toBeEditable();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByTestId("preset-junit-xml").click();
    await page.getByTestId("report-input").fill('<testsuite><testcase name="' + "x".repeat(400) +
      '"><failure><![CDATA[' + "error".repeat(200) + "]]></failure></testcase></testsuite>");
    await page.getByTestId("run-triage").click();
    await page.getByTestId("test-records").locator("summary").click();
    await checkLayout();
  }
});

test("hardening: rapid edits and workspace changes keep the last draft in each tab", async ({ page }) => {
  for (let i = 0; i < 5; i++) {
    await page.getByTestId("selector-input").fill("#next-" + i);
    await page.getByTestId("triage-tab").click();
    await page.getByTestId("report-input").fill(JSON.stringify({ suites: [], label: i }));
    await page.getByTestId("audit-tab").click();
    await expect(page.getByTestId("selector-input")).toHaveValue("#next-" + i);
  }
  await expect(page.getByTestId("stability-score")).toHaveCount(0);
  await page.getByTestId("triage-tab").click();
  await expect(page.getByTestId("report-input")).toHaveValue('{"suites":[],"label":4}');
  await expect(page.getByTestId("triage-summary")).toHaveCount(0);
  await page.getByTestId("preset-junit-xml").click();
  await expect(page.getByTestId("triage-summary")).toBeVisible();
});

test("hardening: SVG and custom element selectors agree with Chromium", async ({ page }) => {
  const html = '<color-chip><svg viewBox="0 0 16 16"><defs><linearGradient id="paint"/></defs></svg></color-chip>';
  await page.getByTestId("clear-audit").click();
  await page.getByTestId("before-html").fill(html);
  for (const selector of ['COLOR-CHIP svg[viewBox="0 0 16 16"] linearGradient', "lineargradient", "LINEARGRADIENT",
    'svg[viewbox="0 0 16 16"]', 'svg[VIEWBOX="0 0 16 16"]', "svg > defs > lineargradient"]) {
    const count = await page.evaluate(({ html, selector }) =>
      new DOMParser().parseFromString(html, "text/html").querySelectorAll(selector).length, { html, selector });
    await page.getByTestId("selector-input").fill(selector);
    await page.getByTestId("run-audit").click();
    await expect(page.getByTestId("matches-before"), selector).toContainText(count + " match");
  }
});

test("hardening: generated CSS and mixed-quote XPath select the same custom element in Chromium", async ({ page }) => {
  const html = '<buy-now data-testid="O&#39;Reilly &quot;Go&quot; \\東京🚀&#8203;">Buy</buy-now>';
  const xpath = "//buy-now[@data-testid=concat('O', \"'\", 'Reilly \"Go\" \\東京🚀\u200b')]";
  await page.getByTestId("clear-audit").click();
  await page.getByTestId("selector-type").selectOption("xpath");
  await page.getByTestId("selector-input").fill(xpath);
  await page.getByTestId("before-html").fill(html);
  await page.getByTestId("run-audit").click();
  await expect(page.getByTestId("matches-before")).toContainText("1 match");
  const css = await page.getByTestId("copy-css").getAttribute("title");
  expect(await page.evaluate(({ html, css, xpath }) => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const matches = doc.querySelectorAll(css!);
    const target = doc.evaluate(xpath, doc, null, XPathResult.FIRST_ORDERED_NODE_TYPE).singleNodeValue;
    return matches.length === 1 && matches[0] === target;
  }, { html, css, xpath })).toBe(true);
});

test("rejects oversized pastes and files before reading or replacing editor contents", async ({ page }) => {
  const before = page.getByTestId("before-html");
  const initial = await before.inputValue();
  const prevented = await before.evaluate(element => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "é".repeat(1024 ** 2 + 1));
    return !element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  expect(prevented).toBe(true);
  await expect(page.getByRole("alert")).toContainText("2048 KiB");
  await expect(before).toHaveValue(initial);
  await expect(page.getByTestId("stability-score")).toHaveCount(0);
  await page.getByTestId("selector-input").fill("a".repeat(4097));
  await expect(page.getByRole("alert")).toContainText("4 KiB");
  await page.evaluate(() => {
    File.prototype.text = async () => { throw new Error("Unreadable file"); };
  });
  const file = page.getByTestId("before-html-file");
  await file.setInputFiles({ name: "large.html", mimeType: "text/html", buffer: Buffer.alloc(2 * 1024 ** 2 + 1) });
  await expect(page.getByRole("alert")).toContainText("2048 KiB");
  await file.setInputFiles("fixtures/checkout.before.html");
  await expect(page.getByRole("alert")).toContainText("Could not read");
  await expect(before).toHaveValue(initial);
  await page.getByTestId("preset-junit-xml").click();
  await page.getByTestId("report-input-file").setInputFiles({
    name: "large.xml", mimeType: "application/xml", buffer: Buffer.alloc(8 * 1024 ** 2 + 1),
  });
  await expect(page.getByRole("alert")).toContainText("8192 KiB");
  await expect(page.getByTestId("triage-summary")).toHaveCount(0);
});

test("delayed uploads preserve sibling edits and yield to newer presets and tab changes", async ({ page }) => {
  await page.evaluate(() => {
    File.prototype.text = () => new Promise(resolve => {
      window.addEventListener("finishread", () => resolve("<button>Uploaded</button>"), { once: true });
    });
  });
  const finish = () => page.evaluate(() => {
    window.dispatchEvent(new Event("finishread"));
    return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  });
  const start = () => page.getByTestId("before-html-file").setInputFiles("fixtures/checkout.before.html");
  const before = page.getByTestId("before-html");
  const selector = page.getByTestId("selector-input");
  await start();
  await expect(page.getByTestId("run-audit")).toBeDisabled();
  await selector.fill("#edited");
  await finish();
  await expect(selector).toHaveValue("#edited");
  await expect(before).toHaveValue("<button>Uploaded</button>");
  await expect(page.getByTestId("run-audit")).toBeEnabled();
  await page.getByTestId("preset-hash").click();
  const expected = await before.inputValue();
  await start();
  await page.getByTestId("preset-hash").click();
  await finish();
  await expect(before).toHaveValue(expected);
  await expect(page.getByTestId("healing-status")).toHaveText("Drift healed");
  await start();
  await page.getByTestId("triage-tab").click();
  await finish();
  await page.getByTestId("audit-tab").click();
  await expect(before).toHaveValue(expected);
  await expect(page.getByTestId("run-audit")).toBeEnabled();
});

test("empty uploads clear stale results and leave the previous input recoverable", async ({ page }) => {
  await page.getByTestId("preset-playwright-json").click();
  const content = page.getByTestId("report-input");
  const previous = await content.inputValue();
  await page.getByTestId("report-input-file").setInputFiles({
    name: "empty.json", mimeType: "application/json", buffer: Buffer.alloc(0),
  });
  await expect(page.getByRole("alert")).toContainText("empty");
  await expect(content).toHaveValue(previous);
  await expect(page.getByTestId("triage-summary")).toHaveCount(0);
  await page.getByTestId("run-triage").click();
  await expect(page.getByTestId("triage-summary")).toBeVisible();
});

test("manual copy remains available until dismissed and restores keyboard focus", async ({ page }) => {
  await page.clock.install();
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  const action = page.getByTestId("copy-css");
  await action.focus();
  await action.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Copy manually" });
  await expect(dialog).toBeVisible();
  await page.clock.fastForward(3000);
  const input = dialog.getByRole("textbox", { name: "Locator" });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('[data-testid="place-order"]');
  expect(await input.evaluate((el: HTMLInputElement) => el.selectionStart === 0 && el.selectionEnd === el.value.length)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(action).toBeFocused();
});

test("keyboard navigation keeps status regions mounted through errors and reruns", async ({ page }) => {
  const audit = page.getByTestId("audit-tab");
  const triage = page.getByTestId("triage-tab");
  await audit.press("End");
  await expect(triage).toBeFocused();
  const status = page.getByTestId("triage-status");
  const handle = await status.elementHandle();
  await page.getByTestId("report-input").fill("{");
  await page.getByTestId("run-triage").click();
  await expect(page.getByRole("alert")).toContainText("Malformed");
  await expect(status).toBeEmpty();
  await page.getByTestId("preset-junit-xml").click();
  await expect(status).toHaveText("Triage complete. 4 tests.");
  expect(await handle.evaluate(node => node.isConnected)).toBe(true);
  await triage.press("Home");
  await expect(audit).toBeFocused();
  const live = page.getByTestId("audit-status");
  const previous = await live.elementHandle();
  await page.getByTestId("clear-audit").click();
  await expect(live).toBeEmpty();
  await page.getByTestId("preset-drift").click();
  await expect(live).toContainText("Audit complete.");
  expect(await previous.evaluate(node => node.isConnected)).toBe(true);
  await audit.press("ArrowLeft");
  await expect(triage).toBeFocused();
});

test("long hyphenated editor tokens and markup stay literal", async ({ page }) => {
  const text = '<button title="a">' + "a-".repeat(24000) + '<img id="untrusted"></button>';
  const editor = page.getByTestId("before-html");
  await editor.fill(text);
  await expect(editor).toHaveValue(text);
  await expect(page.locator(".mirror").first()).toHaveText(text);
  await expect(page.locator("#untrusted")).toHaveCount(0);
  await page.getByTestId("preset-playwright-json").click();
  await page.getByTestId("report-input").fill(JSON.stringify({ suites: [], errors: [{ message: '<img id="untrusted">' }] }));
  await page.getByTestId("run-triage").click();
  await expect(page.getByRole("alert")).toContainText('<img id="untrusted">');
  await expect(page.locator("#untrusted")).toHaveCount(0);
});

test("CSS type uniqueness agrees with Chromium for mixed-case attributes", async ({ page }) => {
  const html = '<button type="SUBMIT">A</button><button type="submit">B</button>';
  const selector = "button[type=submit]";
  const count = await page.evaluate(({ html, selector }) =>
    new DOMParser().parseFromString(html, "text/html").querySelectorAll(selector).length, { html, selector });
  expect(count).toBe(2);
  await page.getByTestId("clear-audit").click();
  await page.getByTestId("before-html").fill(html);
  await page.getByTestId("selector-input").fill(selector);
  await page.getByTestId("run-audit").click();
  await expect(page.getByTestId("matches-before")).toContainText(count + " matches");
});

async function verifyCopies(page: Page, css: string, targetText: string) {
  const snippets = {
    playwright: "page.locator(" + JSON.stringify(css) + ")",
    selenium: "By.cssSelector(" + JSON.stringify(css) + ")",
    css,
  };
  for (const [format, snippet] of Object.entries(snippets)) {
    const button = page.getByTestId("copy-" + format);
    await expect(button).toHaveAttribute("title", snippet);
    await button.click();
    await expect(button).toContainText("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(snippet);
  }

  // Independently resolve the CSS shared by both generated wrappers in Chromium.
  const html = await page.getByTestId("after-html").inputValue();
  const matches = await page.evaluate(({ html, css }) => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return Array.from(doc.querySelectorAll(css), node => node.textContent?.replace(/\s+/g, " ").trim());
  }, { html, css });
  expect(matches).toEqual([targetText]);
}

for (const preset of [
  { id: "drift", selector: ".checkout > .btn-primary", score: 43, factor: "1 path link",
    css: '[data-testid="place-order"]', text: "Place order" },
  { id: "hash", selector: ".pay_a71cf", score: 15, factor: "Generated identifier or class",
    css: '[data-testid="pay"]', text: "Pay now" },
]) {
  test("audits and heals the " + preset.id + " preset and copies all three formats", async ({ page }) => {
    await page.getByTestId("clear-audit").click();
    await page.getByTestId("preset-" + preset.id).click();
    await expect(page.getByTestId("selector-input")).toHaveValue(preset.selector);
    await expect(page.getByTestId("stability-score")).toHaveText(preset.score + "/ 100");
    await page.getByTestId("score-breakdown-toggle").click();
    await expect(page.getByTestId("score-breakdown")).toContainText(preset.factor);
    await expect(page.getByTestId("matches-before")).toContainText("1 match");
    await expect(page.getByTestId("matches-after")).toContainText("0 matches");
    await expect(page.getByTestId("healing-status")).toHaveText("Drift healed");
    const verified = page.getByTestId("verified-locator");
    await expect(verified).toContainText("Unique");
    await expect(verified.locator("code")).toHaveText(preset.css);
    await page.getByTestId("identity-evidence").locator("summary").click();
    await expect(page.getByTestId("identity-evidence")).toContainText("Identity 55/100");
    const list = page.getByTestId("ranked-candidates");
    await expect(list.locator("code").first()).toHaveText(preset.css);
    await expect(list.locator("strong").first()).toHaveText("100");
    if (preset.id === "drift") {
      await list.getByRole("button", { name: "Show all 5 candidates" }).click();
      await expect(list.locator("code")).toHaveText([preset.css, '[aria-label="Place order"]',
        "#submit-order", ".btn-submit", "button"]);
      await expect(list.locator("strong")).toHaveText(["100", "85", "80", "45", "30"]);
    }
    await verifyCopies(page, preset.css, preset.text);
  });
}

test("XPath heals a quoted attribute across non-breaking spaces", async ({ page }) => {
  await page.getByTestId("selector-type").selectOption("xpath");
  await page.getByTestId("selector-input").fill('//button[@id="old"]');
  await page.getByTestId("before-html").fill('<button id="old">Pay now</button>');
  await page.getByTestId("after-html").fill(
    '<button>Cancel</button><button data-testid="pay &quot;now&quot;">Pay&nbsp;now</button>');
  await page.getByTestId("run-audit").click();
  await expect(page.getByTestId("healing-status")).toHaveText("Drift healed");
  await verifyCopies(page, '[data-testid="pay \\22 now\\22 "]', "Pay now");
});

test("scores the endpoints and withholds copies for duplicates or ambiguous repairs", async ({ page }) => {
  const button = '<button data-testid="pay">Pay</button>';
  await page.getByTestId("clear-audit").click();
  await page.getByTestId("before-html").fill(button);
  await page.getByTestId("selector-input").fill("input");
  const run = page.getByTestId("run-audit");
  const score = page.getByTestId("stability-score");
  await run.click();
  await expect(score).toHaveText("0/ 100");
  await expect(page.getByTestId("warnings")).toContainText("No match");
  await page.getByTestId("selector-input").fill('[data-testid="pay"]');
  await run.click();
  await expect(score).toHaveText("100/ 100");
  await expect(page.getByTestId("copy-css")).toBeVisible();
  await page.getByTestId("after-html").fill(button + button);
  await run.click();
  await expect(page.getByTestId("matches-after")).toContainText("2 matches");
  await expect(page.getByTestId("healing-status")).toHaveText("Ambiguous");
  await expect(page.getByTestId("verified-locator")).toHaveCount(0);
  await page.getByTestId("before-html").fill(button + button);
  await run.click();
  await expect(score).toHaveText("60/ 100");
  await expect(page.getByTestId("healing-status")).toHaveText("Invalid original");
  await expect(page.getByTestId("copy-css")).toHaveCount(0);
});

for (const report of [
  { id: "playwright-json", total: 3, passed: 0, unresolved: "submit order", causes: ["network", "selector"],
    failed: "timedOut", message: "ECONNRESET" },
  { id: "junit-xml", total: 4, passed: 1, unresolved: "load profile", causes: ["environment", "assertion"],
    failed: "flakyFailure", message: "Worker process exited" },
]) {
  test(report.id + " separates recovered flakes from possible regressions", async ({ page }) => {
    await page.getByTestId("triage-tab").click();
    await expect(page.getByTestId("triage-tab")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("clear-report").click();
    await page.getByTestId("preset-" + report.id).click();
    await expect(page.getByTestId("format-" + report.id)).toBeChecked();
    await expect(page.getByTestId("triage-summary").locator("strong")).toHaveText(
      [String(report.total), String(report.passed), "1", "1"]);
    await expect(page.getByTestId("triage-results")).toContainText("Skipped 1");
    await expect(page.getByTestId("triage-results")).toContainText("possible regressions");
    const groups = page.getByTestId("cause-groups");
    await expect(groups.locator("summary .cause")).toHaveText(report.causes);
    await expect(groups.locator("summary .count")).toHaveText(["1", "1"]);
    await groups.locator("summary").first().click();
    await expect(groups.getByText(report.unresolved + " · unresolved", { exact: false })).toBeVisible();
    await groups.locator("summary").last().click();
    await expect(groups.getByText("submit order · flaky", { exact: false })).toBeVisible();

    const records = page.getByTestId("test-records");
    await expect(records.locator("details")).toHaveCount(report.total);
    const flaky = records.locator("details").filter({ has: page.getByText("flaky", { exact: true }) });
    await flaky.locator("summary").click();
    await expect(flaky.locator(".attempt strong")).toHaveText(["#1 · " + report.failed, "#2 · passed"]);
    const unresolved = records.locator("details").filter({ has: page.getByText("unresolved", { exact: true }) });
    await unresolved.locator("summary").click();
    await expect(unresolved).toContainText(report.message);
    await expect(unresolved.locator(".attempt strong")).toHaveText(report.id === "playwright-json"
      ? ["#1 · failed"] : ["#1 · error", "#2 · rerunError"]);
  });
}

for (const [kind, selector] of [["css", "button["], ["xpath", "//button[0]"]]) {
  test("invalid " + kind + " shows inline diagnostics and recovers", async ({ page }) => {
    await page.getByTestId("selector-type").selectOption(kind);
    await page.getByTestId("selector-input").fill(selector);
    await page.getByTestId("run-audit").click();
    await expect(page.getByRole("alert")).toContainText("Check selector syntax");
    await expect(page.getByTestId("stability-score")).toHaveCount(0);
    await expect(page.getByTestId("verified-locator")).toHaveCount(0);
    await page.getByTestId("preset-drift").click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByTestId("verified-locator")).toBeVisible();
  });
}

for (const [id, invalid, message] of [
  ["playwright-json", '{"suites":[', "Malformed Playwright JSON"],
  ["junit-xml", "<testsuite><testcase></testsuite>", "Malformed JUnit XML"],
]) {
  test("malformed and blank " + id + " clear stale results and allow recovery", async ({ page }) => {
    const preset = page.getByTestId("preset-" + id);
    await preset.click();
    const summary = page.getByTestId("triage-summary");
    await expect(summary).toBeVisible();
    const input = page.getByTestId("report-input");
    await input.fill(invalid);
    await page.getByTestId("run-triage").click();
    await expect(page.getByRole("alert")).toContainText(message);
    await expect(summary).toHaveCount(0);
    await input.fill("  ");
    await page.getByTestId("run-triage").click();
    await expect(page.getByRole("alert")).toContainText("Supply a nonempty");
    await expect(summary).toHaveCount(0);
    await preset.click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(summary).toBeVisible();
  });
}

test("pasted Playwright JSON with a UTF-8 BOM is accepted", async ({ page }) => {
  await page.getByTestId("triage-tab").click();
  await page.getByTestId("report-input").fill("\uFEFF" + readFileSync("fixtures/playwright.json", "utf8"));
  await page.getByTestId("run-triage").click();
  await expect(page.getByTestId("flaky-count")).toHaveText("1");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

// The web server builds the CLI from the same revision as the static app.
function cli<T>(args: string[]) {
  const stdout = execFileSync(process.execPath, ["dist/cli/index.js", ...args, "--json"], {
    encoding: "utf8", env: { ...process.env, FORCE_COLOR: undefined },
  });
  const result: Result<T> = JSON.parse(stdout);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result;
}

async function upload(page: Page, input: string, file: string) {
  await page.getByTestId(input + "-file").setInputFiles(file);
  await expect(page.getByTestId(input)).toHaveValue(readFileSync(file, "utf8").replace(/\r\n?/g, "\n"));
}

for (const [name, selector] of [["checkout", ".pay_a71cf"], ["profile", "#old"]]) {
  test(name + " snapshot results agree across ten browser and CLI runs", async ({ page }) => {
    const before = "fixtures/" + name + ".before.html";
    const after = "fixtures/" + name + ".after.html";
    await page.context().setOffline(true);
    await page.getByTestId("clear-audit").click();
    await page.getByTestId("selector-input").fill(selector);
    await upload(page, "before-html", before);
    await upload(page, "after-html", after);
    let first;
    for (let run = 0; run < 10; run++) {
      const result = cli<DriftHealingResult>(["audit", "--html", before, "--updated-html", after, "--selector", selector]);
      first ??= result;
      expect(result).toEqual(first);
      const { original, updatedMatchCount, candidates, verified } = result.value;
      expect(result.value.status).toBe("healed");
      await page.getByTestId("run-audit").click();
      await expect(page.getByTestId("healing-status")).toHaveText("Drift healed");
      await expect(page.getByRole("meter", { name: "Selector stability" })).toHaveAttribute("aria-valuenow", String(original.score));
      await expect(page.getByTestId("matches-before")).toContainText(original.matchCount + " match");
      await expect(page.getByTestId("matches-after")).toContainText(updatedMatchCount + " match");
      await expect(page.getByTestId("verified-locator").locator("code")).toHaveText(String(verified?.outputs.css));
      await expect(page.getByTestId("warnings").locator("p")).toHaveText(
        result.warnings.map(w => w.field + " — " + w.message));
      const list = page.getByTestId("ranked-candidates");
      const ranked = candidates[0].locators;
      if (ranked.length > 3) await list.getByRole("button", { name: /Show all/ }).click();
      await expect(list.locator("code")).toHaveText(ranked.map(item => String(item.outputs.css)));
      await expect(list.locator("strong")).toHaveText(ranked.map(item => String(item.score)));
    }
  });
}

for (const [file, format] of [["fixtures/playwright.json", "playwright-json"], ["fixtures/junit.xml", "junit-xml"]]) {
  test(format + " results agree across ten browser and CLI runs", async ({ page }) => {
    await page.context().setOffline(true);
    await page.getByTestId("triage-tab").click();
    await page.getByTestId("clear-report").click();
    await upload(page, "report-input", file);
    await expect(page.getByTestId("format-" + format)).toBeChecked();
    let first;
    for (let run = 0; run < 10; run++) {
      const result = cli<TriageSummary>(["triage", "--report", file, "--format", format]);
      first ??= result;
      expect(result).toEqual(first);
      const { total, counts, tests } = result.value;
      await page.getByTestId("run-triage").click();
      await expect(page.getByTestId("triage-summary").locator("strong")).toHaveText(
        [total, counts.passed, counts.flaky, counts.unresolved].map(String));
      await expect(page.getByTestId("triage-results").locator(".counts")).toHaveText(
        "Skipped " + counts.skipped + " · Expected failures " + counts.expectedFailure + " · Unknown " + counts.unknown);
      const records = page.getByTestId("test-records");
      await expect(records.locator("summary span:first-child")).toHaveText(tests.map(t => t.title));
      await expect(records.locator(".outcome")).toHaveText(tests.map(t => t.outcome));
      await expect(records.locator(".attempt strong")).toHaveText(
        tests.flatMap(t => t.attempts.map(a => "#" + (a.ordinal + 1) + " · " + a.sourceStatus)));
      await expect(page.getByTestId("warnings").locator("p")).toHaveText(
        result.warnings.map(w => w.field + " — " + w.message));
    }
  });
}
