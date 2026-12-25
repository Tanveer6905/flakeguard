// Run with node scripts/stress.mjs after npm run build. Timing is informational.
import assert from "node:assert/strict";
import { auditSelector, healDrift, inputBytes, triageReport } from "../dist/core/index.js";

function measure(name, count, input, run, verify) {
  const bytes = Buffer.byteLength(input);
  assert.ok(bytes <= (name === "audit" || name === "heal" ? inputBytes.html : inputBytes.report));
  const first = run();
  assert.ok(first.ok, JSON.stringify(first.diagnostics));
  verify(first.value);
  const reference = JSON.stringify(first);
  const samples = [];
  for (let i = 0; i < 10; i++) {
    const start = performance.now();
    const result = run();
    const elapsed = performance.now() - start;
    // Include two extra warmups and check deterministic output outside the timed region.
    assert.ok(JSON.stringify(result) === reference, name + " output changed");
    if (i >= 2) samples.push(elapsed);
  }
  samples.sort((a, b) => a - b);
  const median = (samples[3] + samples[4]) / 2;
  console.log(name, count, bytes, median.toFixed(2), samples.at(-1).toFixed(2));
}

console.log(process.version, process.platform, process.arch);
console.log("operation count bytes median_ms max_ms");
for (const n of [2000, 4000, 8000]) {
  const html = Array.from({ length: n }, (_, i) =>
    '<article class="catalog-row"><button class="buy" data-testid="buy-' + i +
    '" title="' + "in-stock-".repeat(10) + '">Buy ' + i + "</button></article>").join("");
  const id = "buy-" + (n - 1);
  const selector = { kind: "css", value: '[data-testid="' + id + '"]' };
  measure("audit", n, html, () => auditSelector({ html, selector }), result => {
    assert.equal(result.score, 100);
    assert.equal(result.matchCount, 1);
  });
  measure("heal", n, html, () => healDrift({
    html: '<button id="old" data-testid="' + id + '">Buy</button>', updatedHtml: html,
    selector: { kind: "css", value: "#old" },
  }), result => {
    assert.equal(result.status, "healed");
    assert.equal(result.verified.outputs.css, selector.value);
  });
}

for (const n of [250, 500, 1000]) {
  const message = "waiting for \x1b[31mlocator\x1b[0m " + "order-".repeat(40);
  const specs = Array.from({ length: n }, (_, i) => ({
    title: "order " + i, tests: [{ results: [
      { status: "failed", retry: 0, error: { message } }, { status: "passed", retry: 1 },
    ] }],
  }));
  const json = JSON.stringify({ suites: [{ title: "orders", specs }] });
  const xml = "<testsuites><testsuite>" + specs.map(({ title }) =>
    '<testcase name="' + title + '"><flakyFailure><![CDATA[' + message +
    "]]></flakyFailure></testcase>").join("") + "</testsuite></testsuites>";
  for (const [format, content] of [["playwright-json", json], ["junit-xml", xml]]) {
    measure(format, n, content, () => triageReport({ format, content }), result => {
      assert.equal(result.total, n);
      assert.equal(result.counts.flaky, n);
      assert.ok(result.tests.every(t => t.cause.category === "selector"));
    });
  }
}

// An incomplete color sequence must not consume the rest of a long failure log.
for (const kib of [256, 512, 1024]) {
  const message = "\x1b[" + "1;".repeat(kib * 512) + " Timeout";
  const test = { results: [{ status: "failed", error: { message } }] };
  const content = JSON.stringify({ suites: [{ specs: [{ title: "log", tests: [test] }] }] });
  measure("log-KiB", kib, content, () => triageReport({ format: "playwright-json", content }), result => {
    assert.equal(result.tests[0].cause.category, "timeout");
    assert.equal(result.tests[0].attempts[0].errors[0], message);
  });
}
