import { SaxesParser } from "saxes";
import { nonempty, reject, stripColors } from "./diagnostics.js";
import { complexity, reportBudget } from "./limits.js";
import type { RawAttempt, RawTest } from "./triage.js";

interface Element {
  name: string;
  attrs: Record<string, string>;
  children: Element[];
  text: string;
}

function invalid(message: string): never {
  reject("content", "INVALID_REPORT", "JUnit XML: " + message);
}

function parseXml(content: string): Element {
  const parser = new SaxesParser();
  const root: Element = { name: "", attrs: {}, children: [], text: "" };
  const stack = [root];
  let elements = 0;
  const location = () => ({ line: parser.line, column: Math.max(1, parser.column) });
  parser.on("error", () => reject("content", "PARSE_ERROR", "Malformed JUnit XML.", location()));
  parser.on("doctype", () => reject("content", "PARSE_ERROR", "JUnit XML cannot contain a DTD.", location()));
  parser.on("opentag", tag => {
    if (stack.length > 128 || ++elements > 50000) complexity("content");
    const element: Element = { name: tag.name, attrs: tag.attributes, children: [], text: "" };
    stack[stack.length - 1].children.push(element);
    stack.push(element);
  });
  const append = (text: string) => {
    const current = stack[stack.length - 1];
    if (current.name !== "system-out" && current.name !== "system-err") current.text += text;
  };
  parser.on("text", append);
  parser.on("cdata", append);
  parser.on("closetag", () => { stack.pop(); });
  // Raw ESC is illegal in XML, including inside CDATA.
  parser.write(stripColors(content)).close();
  return root.children[0];
}

function duration(time?: string): number | null {
  if (!time || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(time.trim())) return null;
  const ms = Math.round(Number(time) * 1000);
  return Number.isSafeInteger(ms) ? ms : null;
}

function details(node: Element): string[] {
  return [node.attrs.type, node.attrs.message, node.text.trim(),
    ...node.children.filter(child => child.name === "stackTrace").map(child => child.text.trim())].filter(nonempty);
}

function normalizeCase(node: Element, identity: RawTest["identity"]): RawTest {
  const { name: title, time } = node.attrs;
  if (!nonempty(title)) invalid("A testcase must have a name.");
  const attempts: RawAttempt[] = [];
  const add = (state: RawAttempt["state"], sourceStatus: string, errors: string[], seconds?: string) => {
    attempts.push({ ordinal: attempts.length, sourceStatus, state, durationMs: duration(seconds), errors });
  };
  const direct = node.children.filter(c => c.name === "failure" || c.name === "error");
  const flaky = (c: Element) => c.name === "flakyFailure" || c.name === "flakyError";
  const rerun = (c: Element) => c.name === "rerunFailure" || c.name === "rerunError";
  const recovered = node.children.some(flaky);
  const firstRerun = node.children.findIndex(rerun);
  const retried = firstRerun !== -1;
  const skipped = node.children.some(c => c.name === "skipped");
  const unsupported = node.children.some(c => /retry|rerun|flaky/i.test(c.name) && !flaky(c) && !rerun(c));
  const contradictory = unsupported || (skipped && (direct.length || recovered || retried))
    || (recovered && (direct.length || retried))
    || (retried && (!direct.length || firstRerun < node.children.indexOf(direct[direct.length - 1])));

  if (skipped) add("skip", "skipped", [], time);
  if (direct.length) add("fail", direct.map(c => c.name).join("+"), direct.flatMap(details), time);
  for (const child of node.children) {
    if (flaky(child) || rerun(child)) add("fail", child.name, details(child), child.attrs.time);
  }
  if (!contradictory && !direct.length && !skipped) add("pass", "passed", [], time);
  if (contradictory) return { identity, title, attempts, uncertainty: "Conflicting or unsupported JUnit retry markers." };
  return { identity, title, attempts };
}

export function parseJUnit(content: string) {
  const root = parseXml(content);
  if (!["testsuites", "testsuite"].includes(root.name)) invalid("Expected testsuites or testsuite root.");
  const records: RawTest[] = [];
  const countRecord = reportBudget();
  const stack = [{ node: root, path: [] as string[], file: "", project: "", browser: "" }];
  while (stack.length) {
    const current = stack.pop()!;
    const { node, path } = current;
    const file = node.attrs.file || current.file;
    const project = node.attrs.project || current.project;
    const browser = node.attrs.browser || current.browser;
    if (node.name === "testcase") {
      if (node.children.some(c => ["testcase", "testsuite", "testsuites"].includes(c.name))) {
        invalid("Nested record inside testcase.");
      }
      countRecord(path, file, node.attrs.classname ?? "", node.attrs.name ?? "", project, browser);
      records.push(normalizeCase(node, [path, file, node.attrs.classname ?? "", node.attrs.name,
        project, browser, records.length]));
      continue;
    }
    const next = node.attrs.name ? [...path, node.attrs.name] : path;
    for (const child of [...node.children].reverse()) {
      if (["properties", "system-out", "system-err"].includes(child.name)) continue;
      if (child.name !== "testsuite" && child.name !== "testsuites"
          && !(child.name === "testcase" && node.name === "testsuite")) {
        invalid("Unexpected element inside " + node.name + ": " + child.name);
      }
      stack.push({ node: child, path: next, file, project, browser });
    }
  }
  return { records, runErrors: [] as string[] };
}
