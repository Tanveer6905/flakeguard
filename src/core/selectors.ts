import { analyze, reject } from "./diagnostics.js";
import { normalize, snapshot, type NodeInfo } from "./html.js";
import { equivalents, format } from "./locators.js";
import { compile, type Query } from "./query.js";
import { score, stable, stableKeys } from "./scoring.js";
import type {
  CandidateLocator, Diagnostic, DriftHealingResult, Factor, GateConfig, GateResult,
  Locator, Result, SelectorAuditInput, Target,
} from "./types.js";

function audit(locator: Locator, query: Query, matches: NodeInfo[], nodes: NodeInfo[]): CandidateLocator {
  const best = matches.length === 1 ? equivalents(matches[0], nodes)[0] : undefined;
  return { locator, matchCount: matches.length, ...score(query.features, matches.length), outputs: best?.outputs ?? format() };
}

function identity(old: NodeInfo) {
  const keys = stableKeys.filter(key => stable(old.attr(key)));
  const id = stable(old.uniqueId) ? old.uniqueId : "";
  return { old, keys, id, placeholder: normalize(old.attr("placeholder")) };
}

function compare({ old, keys, id, placeholder }: ReturnType<typeof identity>, node: NodeInfo): Target | undefined {
  if (old.role && node.role && old.role !== node.role) return;
  if (old.stableTestId && node.stableTestId && old.stableTestId !== node.stableTestId) return;

  const evidence: Factor[] = [];
  const add = (rule: string, points: number) => evidence.push({ rule, points, explanation: "Same " + rule });
  if (old.stableTestId && old.stableTestId === node.stableTestId) add("test ID", 60);
  if (old.role && old.role === node.role && old.name && old.name === node.name) add("role and name", 45);
  else if (old.label && old.label === node.label) add("associated label", 45);
  if (id && id === node.uniqueId) add("ID", 35);
  const key = keys.find(key => old.attr(key) === node.attr(key));
  if (key) add(key, 30);
  if (placeholder && placeholder === normalize(node.attr("placeholder"))) add("placeholder", 20);
  if (old.ancestorId && old.ancestorId === node.ancestorId) add("ancestor test ID", 15);
  if (old.tag === node.tag) add("tag", 10);
  const identityScore = Math.min(100, evidence.reduce((sum, f) => sum + f.points, 0));
  return { documentIndex: node.index, identityScore, evidence, locators: [] };
}

function heal(original: CandidateLocator, query: Query, old: NodeInfo | undefined, nodes: NodeInfo[]): DriftHealingResult {
  const matches = query.find(nodes);
  const result: DriftHealingResult = {
    original, updatedMatchCount: matches.length, status: "invalid-original", candidates: [], verified: null,
  };
  if (!old) return result;
  const originalIdentity = identity(old);
  for (const node of nodes) {
    const candidate = compare(originalIdentity, node);
    if (candidate) result.candidates.push(candidate);
  }
  result.candidates.sort((a, b) => b.identityScore - a.identityScore || a.documentIndex - b.documentIndex);
  const [first, second] = result.candidates;
  result.status = "insufficient";
  if (!first || first.identityScore < 55) return result;
  if (first.identityScore - (second?.identityScore ?? 0) < 10) return { ...result, status: "ambiguous" };

  const winner = nodes[first.documentIndex];
  first.locators = equivalents(winner, nodes);
  const best = first.locators[0];
  if (matches.length === 1 && matches[0] === winner) {
    return { ...result, status: "unchanged", verified: { ...original, outputs: best?.outputs ?? format() } };
  }
  return best ? { ...result, status: "healed", verified: best } : result;
}

function inspect(input: SelectorAuditInput, warnings: Diagnostic[]) {
  if (!input || typeof input !== "object") reject("input", "INVALID_INPUT", "Expected an audit input.");
  const nodes = snapshot(input.html, "html", warnings);
  const query = compile(input.selector);
  const matches = query.find(nodes);
  if (!matches.length) warnings.push({ field: "selector", code: "NO_MATCH", message: "No match in the supplied light DOM." });
  const original = audit(input.selector, query, matches, nodes);
  return { original, query, old: matches.length === 1 ? matches[0] : undefined };
}

export function healDrift(input: SelectorAuditInput): Result<DriftHealingResult> {
  return analyze(warnings => {
    const { original, query, old } = inspect(input, warnings);
    if (input.updatedHtml === undefined) reject("updatedHtml", "EMPTY_INPUT", "Supply the updated snapshot.");
    return heal(original, query, old, snapshot(input.updatedHtml, "updatedHtml", warnings));
  });
}

export function auditSelector(input: SelectorAuditInput & { updatedHtml: string }): Result<DriftHealingResult>;
export function auditSelector(input: SelectorAuditInput & { updatedHtml?: undefined }): Result<CandidateLocator>;
export function auditSelector(input: SelectorAuditInput): Result<CandidateLocator | DriftHealingResult>;
export function auditSelector(input: SelectorAuditInput): Result<CandidateLocator | DriftHealingResult> {
  if (input?.updatedHtml !== undefined) return healDrift(input);
  return analyze(warnings => inspect(input, warnings).original);
}

export function evaluateGate(inputs: SelectorAuditInput[], config: GateConfig = {}): GateResult {
  const diagnostics: Diagnostic[] = [];
  if (!config || typeof config !== "object" || Array.isArray(config)
    || ("minScore" in config && !Object.hasOwn(config, "minScore"))
    || Object.keys(config).some(key => key !== "minScore")
    || (config.minScore !== undefined && (!Number.isInteger(config.minScore) || config.minScore < 0 || config.minScore > 100))) {
    return { exitCode: 2, minScore: null, audits: [], diagnostics: [
      { code: "INVALID_CONFIG", field: "config", message: "Only integer minScore from 0 to 100 is supported." },
    ] };
  }
  const minScore = config.minScore ?? 70;
  if (!Array.isArray(inputs) || !inputs.length) {
    diagnostics.push({ code: "EMPTY_INPUT", field: "inputs", message: "Supply at least one selector." });
    return { exitCode: 2, minScore, audits: [], diagnostics };
  }
  // Array.map skips holes. Reject missing entries before allocating the output.
  for (let i = 0; i < inputs.length; i++) {
    if (!Object.hasOwn(inputs, i)) {
      diagnostics.push({ code: "INVALID_INPUT", field: "inputs[" + i + "]", message: "Missing selector input." });
      return { exitCode: 2, minScore, audits: [], diagnostics };
    }
  }
  let exitCode: GateResult["exitCode"] = 0;
  const audits = inputs.map((input, index) => {
    const result = analyze(warnings => inspect(input, warnings).original);
    if (!result.ok) {
      exitCode = 2;
      diagnostics.push(...result.diagnostics.map(d => ({ ...d, field: "inputs[" + index + "]." + d.field })));
    } else if (!exitCode && (result.value.matchCount !== 1 || result.value.score < minScore)) {
      exitCode = 1;
    }
    return result;
  });
  return { exitCode, minScore, audits, diagnostics };
}
