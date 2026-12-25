import { parse } from "css-what";
import { nonempty, reject } from "./diagnostics.js";
import { checkSize } from "./limits.js";
import { normalize, type NodeInfo } from "./html.js";
import { type Features, type Signal } from "./scoring.js";
import type { Locator } from "./types.js";

type Match = (node: NodeInfo) => boolean;
interface Step {
  descendant: boolean;
  signals: Signal[];
  filters: (Match | number)[];
}
export interface Query {
  features: Features;
  find: (nodes: NodeInfo[]) => NodeInfo[];
}

function invalid(): never {
  reject("selector", "INVALID_SELECTOR", "Check selector syntax and positive integer positions.");
}
function unsupported(): never {
  reject("selector", "UNSUPPORTED_SELECTOR", "Selector outside the supported light DOM subset.");
}

function attribute(step: Step, key: string, value: string, token = false, htmlCss = false) {
  step.signals.push({ key, value });
  // HTML type values are ASCII case-insensitive in CSS. XPath remains literal.
  if (htmlCss && key === "type") {
    const fold = (s: string) => s.replace(/[A-Z]/g, c => c.toLowerCase());
    const expected = fold(value);
    step.filters.push(node => node.has(key) && (node.html ? fold(node.attr(key)) === expected : node.attr(key) === value));
    return;
  }
  step.filters.push(node => node.has(key) && (token
    ? node.attr(key).split(/[ \t\r\n\f]+/).includes(value)
    : node.attr(key) === value));
}

function position(value: string) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) invalid();
  return Number(value);
}

function css(source: string): Query {
  // css-what accepts empty values and leading digits. Inspect syntax only,
  // leaving quoted data and escaped identifiers intact for the real parser.
  const syntax = source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\\(?:[\da-f]{1,6}\s?|.)|:nth-child\([^)]*\)/gi, "x");
  if (syntax.includes(">>>")) unsupported();
  if (/=\s*\]|(?:^|[.#> \t\r\n\f=])-?\d/.test(syntax)) invalid();
  // Unquoted equality values must be CSS identifiers. Escapes and quoted
  // strings have already been masked, so punctuation in those stays valid.
  for (const match of syntax.matchAll(/\[([^\]]*)\]/g)) {
    const equality = /^\s*[\w\u0080-\uFFFF-]+\s*=/.exec(match[1]);
    if (equality && !/^(?:--|-?[a-z_\u0080-\uFFFF])[\w\u0080-\uFFFF-]*(?:\s+[is])?$/i
      .test(match[1].slice(equality[0].length).trim())) invalid();
  }
  let groups: ReturnType<typeof parse>;
  try {
    groups = parse(source);
  } catch {
    invalid();
  }
  if (groups.length !== 1) unsupported();
  const steps: Step[] = [];
  let step: Step = { descendant: true, signals: [], filters: [] };
  let positions = 0;
  for (const part of groups[0]) {
    switch (part.type) {
      case "child": case "descendant":
        if (!step.filters.length) invalid();
        steps.push(step);
        step = { descendant: part.type === "descendant", signals: [], filters: [] };
        break;
      case "tag": case "universal":
        if (part.namespace !== null) unsupported();
        if (step.filters.length) invalid();
        step.filters.push(node => part.type === "universal" || node.tag === part.name.toLowerCase());
        break;
      case "attribute": {
        const token = part.action === "element" && part.name === "class" && part.ignoreCase === "quirks";
        if (part.namespace !== null || typeof part.ignoreCase === "boolean"
            || (!token && part.action !== "equals")) unsupported();
        attribute(step, part.name.toLowerCase(), part.value, token, true);
        break;
      }
      case "pseudo": {
        if (part.name !== "nth-child") unsupported();
        if (typeof part.data !== "string") invalid();
        if (/[a-z]/i.test(part.data)) unsupported();
        const index = position(part.data.trim());
        step.filters.push(node => node.position === index);
        positions++;
        break;
      }
      default: unsupported();
    }
  }
  if (!step.filters.length) invalid();
  steps.push(step);
  return path(steps, positions, false);
}

function xpath(source: string): Query {
  const steps: Step[] = [];
  let rest = source;
  let positions = 0;
  while (rest) {
    const head = /^(\/\/?)(\*|[a-zA-Z_][\w.-]*)/.exec(rest);
    if (!head) {
      if (/^[\s|(:]/.test(rest) || rest.startsWith("..")) unsupported();
      invalid();
    }
    rest = rest.slice(head[0].length);
    const step: Step = {
      descendant: head[1] === "//", signals: [],
      filters: [node => head[2] === "*" || node.tag === head[2]],
    };
    while (rest.startsWith("[")) {
      const predicate = /^\[\s*(?:(\d+)|@([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'))\s*\]/.exec(rest);
      if (!predicate) {
        if (/^\[[^\]]+\]/.test(rest)) unsupported();
        invalid();
      }
      if (predicate[1]) {
        step.filters.push(position(predicate[1]));
        positions++;
      } else {
        attribute(step, predicate[2], predicate[3] ?? predicate[4]);
      }
      rest = rest.slice(predicate[0].length);
    }
    steps.push(step);
  }
  return path(steps, positions, !source.startsWith("//"));
}

function path(steps: Step[], positions: number, absolute: boolean): Query {
  return {
    features: { steps: steps.map(step => step.signals), positions, absolute },
    find(nodes) {
      let matches: NodeInfo[] = [];
      for (const [index, step] of steps.entries()) {
        if (index && !matches.length) break;
        const previous = new Set(matches);
        matches = nodes.filter(node => {
          if (!index) return step.descendant || !node.parent;
          if (!node.parent || !previous.has(node.parent)) return false;
          // Preorder traversal lets descendants inherit the match in one pass.
          if (step.descendant) previous.add(node);
          return true;
        });
        for (const predicate of step.filters) {
          if (typeof predicate === "function") {
            matches = matches.filter(predicate);
          } else {
            // XPath positions are local to each parent, after preceding predicates.
            const counts = new Map<NodeInfo | undefined, number>();
            matches = matches.filter(node => {
              const count = (counts.get(node.parent) ?? 0) + 1;
              counts.set(node.parent, count);
              return count === predicate;
            });
          }
        }
      }
      return matches;
    },
  };
}

export function compile(locator: Locator): Query {
  if (!locator || typeof locator !== "object") invalid();
  if (locator.kind === "role") {
    checkSize(locator.role, "selector", "selector");
    checkSize(locator.name, "selector", "selector");
    if (!nonempty(locator.role) || !nonempty(locator.name)) invalid();
    const role = normalize(locator.role);
    const name = normalize(locator.name);
    return semantic("role-name", name, node => node.role === role && node.name === name);
  }
  checkSize(locator.value, "selector", "selector");
  if (!nonempty(locator.value)) invalid();
  const value = locator.value;
  switch (locator.kind) {
    case "css": return css(value.trim());
    case "xpath": return xpath(value.trim());
    case "testId": return semantic("data-testid", value, node => node.attr("data-testid") === value);
    case "label": case "placeholder": {
      const expected = normalize(value);
      return locator.kind === "label"
        ? semantic("associated-label", value, node => node.label === expected)
        : semantic("placeholder", value, node => normalize(node.attr("placeholder")) === expected);
    }
    default: unsupported();
  }
}

function semantic(key: string, value: string, matches: Match): Query {
  return {
    features: { steps: [[{ key, value }]], positions: 0, absolute: false, semantic: true },
    find: nodes => nodes.filter(matches),
  };
}
