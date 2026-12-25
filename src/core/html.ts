import { parse, type DefaultTreeAdapterMap } from "parse5";
import type { Diagnostic } from "./types.js";
import { nonempty, reject } from "./diagnostics.js";
import { checkSize, complexity } from "./limits.js";
import { stable } from "./scoring.js";

type Element = DefaultTreeAdapterMap["element"];

export interface NodeInfo {
  index: number;
  parent?: NodeInfo;
  position: number;
  tag: string;
  cssTag: string;
  cssAttrs: ReadonlyMap<string, string>;
  html: boolean;
  attr: (key: string) => string;
  has: (key: string) => boolean;
  role: string;
  name: string;
  label: string;
  uniqueId: string;
  stableTestId: string;
  ancestorId: string;
}

export function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function foldAscii(value: string): string {
  return value.replace(/[A-Z]/g, c => c.toLowerCase());
}

function roleOf(element: Element, attr: NodeInfo["attr"]): string {
  const explicit = normalize(attr("role"));
  if (explicit) return explicit;
  switch (element.tagName) {
    case "a": return element.attrs.some(a => a.name === "href") ? "link" : "";
    case "button": return "button";
    case "textarea": return "textbox";
    case "input":
      switch (attr("type").toLowerCase()) {
        case "checkbox": return "checkbox";
        case "radio": return "radio";
        case "button": case "submit": case "reset": return "button";
        case "": case "text": return "textbox";
      }
  }
  return "";
}

function text(element: Element): string {
  if (element.tagName === "style" || element.tagName === "script") return "";
  const stack = element.childNodes.slice().reverse();
  const parts: string[] = [];
  while (stack.length) {
    const child = stack.pop()!;
    if ("value" in child) parts.push(child.value);
    if ("tagName" in child && !["style", "script"].includes(child.tagName)) {
      for (let i = child.childNodes.length - 1; i >= 0; i--) stack.push(child.childNodes[i]);
    }
  }
  return normalize(parts.join(""));
}

export function snapshot(html: string, field: string, warnings: Diagnostic[]): NodeInfo[] {
  checkSize(html, "html", field);
  if (!nonempty(html)) reject(field, "EMPTY_INPUT", "Supply an HTML snapshot.");
  function warn(issue: Diagnostic) {
    if (warnings.length >= 1000) complexity(field);
    warnings.push(issue);
  }
  const document = parse(html.replace(/^\uFEFF/, ""), {
    sourceCodeLocationInfo: true,
    onParseError(error) {
      if (error.code !== "missing-doctype") warn({
        field, code: "HTML_RECOVERY", message: error.code, line: error.startLine, column: error.startCol,
      });
    },
  });
  const nodes: NodeInfo[] = [];
  const elements: Element[] = [];
  const ids = new Map<string, NodeInfo | null>();
  const stack: { element: Element; parent?: NodeInfo; position: number; depth: number }[] = [];
  function enqueue(children: Element["childNodes"], parent?: NodeInfo, depth = 1) {
    const items = children.filter((c): c is Element => "tagName" in c);
    if (items.length && (depth > 256 || nodes.length + stack.length + items.length > 20000)) complexity(field);
    for (let i = items.length - 1; i >= 0; i--) stack.push({ element: items[i], parent, position: i + 1, depth });
  }
  enqueue(document.childNodes);
  while (stack.length) {
    const { element, parent, position, depth } = stack.pop()!;
    const attrs = new Map(element.attrs.map(a => [a.name, a.value]));
    const attr = (key: string) => attrs.get(key) ?? "";
    const isHtml = element.namespaceURI === "http://www.w3.org/1999/xhtml";
    const node: NodeInfo = {
      index: nodes.length, parent, position, tag: element.tagName, attr, has: key => attrs.has(key),
      html: isHtml,
      // parse5 restores SVG casing. Chromium folds CSS names in HTML documents.
      cssTag: isHtml ? element.tagName : foldAscii(element.tagName),
      cssAttrs: isHtml ? attrs : new Map(element.attrs.map(a => [foldAscii(a.name), a.value])),
      role: roleOf(element, attr), name: "", label: "",
      uniqueId: "",
      stableTestId: stable(attr("data-testid")) ? attr("data-testid") : "",
      ancestorId: parent?.stableTestId || parent?.ancestorId || "",
    };
    nodes.push(node);
    elements.push(element);
    const id = attr("id");
    if (id) {
      if (ids.get(id)) warn({ field, code: "DUPLICATE_ID", message: "Ambiguous ID reference: " + id });
      ids.set(id, ids.has(id) ? null : node);
    }
    if (node.tag === "iframe" || node.tag === "frame" || attrs.has("shadowrootmode")) {
      warn({ field, code: "LIGHT_DOM_ONLY", message: "Frame and shadow content is unavailable." });
    }
    enqueue(element.childNodes, node, depth + 1);
  }
  if (!elements.some(el => el.sourceCodeLocation?.startTag)) {
    reject(field, "INVALID_HTML", "No usable HTML elements found.");
  }

  const wrapped = new Map<NodeInfo, NodeInfo>();
  const controls = new Set(["input", "textarea", "select", "button", "output", "meter", "progress"]);
  const labelable = (node: NodeInfo) => controls.has(node.tag)
    && !(node.tag === "input" && node.attr("type").toLowerCase() === "hidden");
  for (const control of nodes) {
    if (ids.get(control.attr("id")) === control) control.uniqueId = control.attr("id");
    if (!labelable(control)) continue;
    for (let p = control.parent; p; p = p.parent) {
      if (p.tag === "label" && !wrapped.has(p)) wrapped.set(p, control);
    }
  }
  const references = new Map<NodeInfo, string>();
  let textBudget = 4 * 1024 ** 2;
  function nameText(node: NodeInfo) {
    const value = references.get(node) ?? text(elements[node.index]);
    references.set(node, value);
    textBudget -= value.length + 1;
    if (textBudget < 0) complexity(field);
    return value;
  }
  const labels = new Map<NodeInfo, string[]>();
  for (const node of nodes) {
    if (node.tag !== "label") continue;
    const control = node.has("for") ? ids.get(node.attr("for")) : wrapped.get(node);
    if (control && labelable(control)) {
      const parts = labels.get(control) ?? [];
      parts.push(nameText(node));
      labels.set(control, parts);
    } else if (node.has("for")) {
      warn({ field, code: "UNRESOLVED_REFERENCE", message: "Label target not found." });
    }
  }
  for (const node of nodes) {
    const refs = node.attr("aria-labelledby").split(/\s+/).filter(Boolean);
    const names = refs.map(ref => {
      const match = ids.get(ref);
      if (match) return nameText(match);
      if (match === undefined) warn({ field, code: "UNRESOLVED_REFERENCE", message: "Missing aria-labelledby target: " + ref });
      return "";
    });
    node.label = normalize(labels.get(node)?.join(" ") ?? "");
    node.name = normalize(names.join(" ")) || normalize(node.attr("aria-label")) || node.label
      || (["button", "link"].includes(node.role) ? nameText(node) : "");
  }
  return nodes;
}
