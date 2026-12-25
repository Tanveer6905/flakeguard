import type { NodeInfo } from "./html.js";
import { complexity, tooLarge } from "./limits.js";
import { compile } from "./query.js";
import { score, stable, stableKeys } from "./scoring.js";
import type { CandidateLocator, Outputs } from "./types.js";

function hex(char: string): string {
  return "\\" + char.codePointAt(0)!.toString(16) + " ";
}

function identifier(value: string): string {
  return Array.from(value, (char, i) => {
    if (/\d/.test(char) && (i === 0 || (i === 1 && value[0] === "-"))) return hex(char);
    return /[a-zA-Z0-9_-]/.test(char) && value !== "-" ? char : hex(char);
  }).join("");
}

function attribute(key: string, value: string): string {
  const literal = value.replace(/["\\\x00-\x1f\x7f]/g, hex);
  return "[" + key + '="' + literal + '"]';
}

export function format(css?: string): Outputs {
  if (!css) {
    const reason = { unsupported: "No unique CSS equivalent verified on this snapshot." };
    return { css: reason, playwrightTs: reason, seleniumJava: reason };
  }
  const java = css.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return {
    css,
    playwrightTs: "page.locator(" + JSON.stringify(css) + ")",
    seleniumJava: 'By.cssSelector("' + java + '")',
  };
}

export function equivalents(target: NodeInfo, nodes: NodeInfo[]): CandidateLocator[] {
  const { tag, ancestorId } = target;
  const attr = (key: string) => tooLarge(target.attr(key), "selector") ? "" : target.attr(key);
  const queries = new Set<string>();
  if (!tooLarge(tag, "selector")) queries.add(identifier(tag));
  for (const key of ["data-testid", ...stableKeys]) {
    if (stable(attr(key))) queries.add(attribute(key, attr(key)));
  }
  if (stable(attr("id"))) queries.add("#" + identifier(attr("id")));
  for (const key of ["aria-label", "placeholder", "title"]) {
    if (attr(key).trim()) queries.add(attribute(key, attr(key)));
  }
  if (attr("role").trim() && attr("aria-label").trim()) {
    queries.add(attribute("role", attr("role")) + attribute("aria-label", attr("aria-label")));
  }
  const classes = new Set(target.attr("class").split(/[ \t\r\n\f]+/).filter(Boolean));
  if (classes.size > 128) complexity("class");
  for (const token of classes) {
    if (!tooLarge(token, "selector") && stable(token)) queries.add("." + identifier(token));
  }
  if (ancestorId && !tooLarge(ancestorId, "selector")) {
    const prefix = attribute("data-testid", ancestorId) + " ";
    for (const css of [...queries]) queries.add(prefix + css);
  }

  const candidates: (CandidateLocator & { locator: { kind: "css"; value: string } })[] = [];
  for (const value of queries) {
    if (tooLarge(value, "selector")) continue;
    const locator = { kind: "css", value } as const;
    const query = compile(locator);
    const found = query.find(nodes);
    if (found.length !== 1 || found[0] !== target) continue;
    candidates.push({ locator, matchCount: 1, ...score(query.features, 1), outputs: format(value) });
  }
  return candidates.sort((a, b) => {
    const left = a.locator.value;
    const right = b.locator.value;
    return b.score - a.score || left.length - right.length || (left < right ? -1 : left > right ? 1 : 0);
  });
}
