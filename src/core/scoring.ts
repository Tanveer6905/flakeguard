import type { Factor } from "./types.js";

export const stableKeys = ["name", "data-qa", "data-cy"];
export const identifierKeys = ["data-testid", "id", ...stableKeys];

export function dynamic(value: string): boolean {
  return /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
    || value.split(/[-_]/).some(token => /^\d{6,}$/.test(token)
      || (/^[\da-f]{5,}$/i.test(token) && /\d/.test(token) && /[a-f]/i.test(token)));
}

export function stable(value: string): boolean {
  return Boolean(value.trim()) && !dynamic(value);
}

export interface Signal {
  key: string;
  value: string;
}

export interface Features {
  steps: Signal[][];
  positions: number;
  absolute: boolean;
  semantic?: boolean;
}

function base(step: Signal[], semantic = false): Factor {
  const keys = new Set(step.filter(s => s.value.trim()).map(s => s.key));
  if (!semantic) {
    keys.delete("role-name");
    keys.delete("associated-label");
  }
  const weights: [string, number][] = [
    ["data-testid", 90], ["role-name", 85], ["associated-label", 80],
    ["aria-label", 75], ["id", 70], ["name", 65], ["data-cy", 65], ["data-qa", 65],
    ["placeholder", 60], ["title", 59], ["role", 45], ["class", 35],
  ];
  if (keys.has("role") && keys.has("aria-label")) keys.add("role-name");
  const [rule, points] = weights.find(([key]) => keys.has(key)) ?? ["element", 20];
  return { rule, points, explanation: "Strongest final signal: " + rule };
}

export function score(features: Features, count: number) {
  const { steps, positions, absolute } = features;
  const factors = [base(steps[steps.length - 1], features.semantic)];
  const unstable = steps.some(step => step.some(({ key, value }) =>
    key === "class" ? value.split(/\s+/).some(dynamic) : identifierKeys.includes(key) && dynamic(value)));
  if (unstable) factors.push({ rule: "dynamic", points: -30, explanation: "Generated identifier or class" });
  if (absolute) factors.push({ rule: "absolute", points: -5, explanation: "Absolute XPath" });
  if (positions) factors.push({ rule: "position", points: -15 * positions, explanation: positions + " positional predicates" });
  if (steps.length > 1) factors.push({
    rule: "depth", points: -Math.min(10, 2 * (steps.length - 1)), explanation: (steps.length - 1) + " path links",
  });
  factors.push({
    rule: "uniqueness", points: count === 1 ? 10 : count === 0 ? -40 : -30,
    explanation: count + " matching elements",
  });
  const sum = factors.reduce((total, f) => total + f.points, 0);
  const score = Math.max(0, Math.min(100, sum));
  if (score !== sum) factors.push({ rule: "clamp", points: score - sum, explanation: "Limit to 0–100" });
  return { score, factors };
}
