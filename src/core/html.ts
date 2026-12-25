import { parse, type DefaultTreeAdapterMap } from "parse5";
import type { Diagnostic } from "./types.js";
import { nonempty, reject } from "./diagnostics.js";
import { stable } from "./scoring.js";

type Element = DefaultTreeAdapterMap["element"];

export interface NodeInfo {
  index: number;
  parent?: NodeInfo;
  position: number;
  tag: string;
  attr: (key: string) => string;
  has: (key: string) => boolean;
  role: string;
  name: string;
  label: string;
  ancestorId: string;
}

export function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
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
  if (!nonempty(html)) reject(field, "EMPTY_INPUT", "Supply an HTML snapshot.");
  const document = parse(html.replace(/^\uFEFF/, ""), {
    sourceCodeLocationInfo: true,
    onParseError(error) {
      if (error.code !== "missing-doctype") warnings.push({
        field, code: "HTML_RECOVERY", message: error.code, line: error.startLine, column: error.startCol,
      });
    },
  });
  const nodes: NodeInfo[] = [];
  const elements: Element[] = [];
  const ids = new Map<string, NodeInfo>();
  const stack: { element: Element; parent?: NodeInfo; position: number }[] = [];
  function enqueue(children: Element["childNodes"], parent?: NodeInfo) {
    const items = children.filter((c): c is Element => "tagName" in c);
    for (let i = items.length - 1; i >= 0; i--) stack.push({ element: items[i], parent, position: i + 1 });
  }
  enqueue(document.childNodes);
  while (stack.length) {
    const { element, parent, position } = stack.pop()!;
    const attrs = new Map(element.attrs.map(a => [a.name, a.value]));
    const attr = (key: string) => attrs.get(key) ?? "";
    const parentId = parent?.attr("data-testid") ?? "";
    const node: NodeInfo = {
      index: nodes.length, parent, position, tag: element.tagName, attr, has: key => attrs.has(key),
      role: roleOf(element, attr), name: "", label: "",
      ancestorId: stable(parentId) ? parentId : parent?.ancestorId ?? "",
    };
    nodes.push(node);
    elements.push(element);
    if (attr("id") && !ids.has(attr("id"))) ids.set(attr("id"), node);
    if (node.tag === "iframe" || node.tag === "frame" || attrs.has("shadowrootmode")) {
      warnings.push({ field, code: "LIGHT_DOM_ONLY", message: "Frame and shadow content is unavailable." });
    }
    enqueue(element.childNodes, node);
  }
  if (!elements.some(el => el.sourceCodeLocation?.startTag)) {
    reject(field, "INVALID_HTML", "No usable HTML elements found.");
  }

  const wrapped = new Map<NodeInfo, NodeInfo>();
  const controls = new Set(["input", "textarea", "select", "button", "output", "meter", "progress"]);
  const labelable = (node: NodeInfo) => controls.has(node.tag)
    && !(node.tag === "input" && node.attr("type").toLowerCase() === "hidden");
  for (const control of nodes) {
    if (!labelable(control)) continue;
    for (let p = control.parent; p; p = p.parent) {
      if (p.tag === "label" && !wrapped.has(p)) wrapped.set(p, control);
    }
  }
  const labels = new Map<NodeInfo, string[]>();
  for (const node of nodes) {
    if (node.tag !== "label") continue;
    const control = node.has("for") ? ids.get(node.attr("for")) : wrapped.get(node);
    if (control && labelable(control)) {
      const parts = labels.get(control) ?? [];
      parts.push(text(elements[node.index]));
      labels.set(control, parts);
    } else if (node.has("for")) {
      warnings.push({ field, code: "UNRESOLVED_REFERENCE", message: "Label target not found." });
    }
  }
  for (const node of nodes) {
    const refs = node.attr("aria-labelledby").split(/\s+/).filter(Boolean);
    const names = refs.map(ref => {
      const match = ids.get(ref);
      if (match) return text(elements[match.index]);
      warnings.push({ field, code: "UNRESOLVED_REFERENCE", message: "Missing aria-labelledby target: " + ref });
      return "";
    });
    node.label = normalize(labels.get(node)?.join(" ") ?? "");
    node.name = normalize(names.join(" ")) || normalize(node.attr("aria-label")) || node.label
      || (["button", "link"].includes(node.role) ? text(elements[node.index]) : "");
  }
  return nodes;
}
