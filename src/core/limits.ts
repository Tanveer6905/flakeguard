import { reject } from "./diagnostics.js";

export const inputBytes = Object.freeze({ selector: 4096, html: 2 * 1024 ** 2, report: 8 * 1024 ** 2 });
export type InputKind = keyof typeof inputBytes;

export function sizeMessage(kind: InputKind): string {
  return "Input exceeds the " + inputBytes[kind] / 1024 + " KiB limit for " + kind + ".";
}

export function tooLarge(text: string, kind: InputKind): boolean {
  const limit = inputBytes[kind];
  // ASCII needs one byte, and no UTF-16 code unit requires more than three.
  return text.length > limit || (text.length * 3 > limit && new TextEncoder().encode(text).length > limit);
}

export function checkSize(text: string, kind: InputKind, field: string) {
  if (typeof text === "string" && tooLarge(text, kind)) reject(field, "INPUT_TOO_LARGE", sizeMessage(kind));
}

export function complexity(field: string): never {
  reject(field, "INPUT_TOO_COMPLEX", "Input is too complex. Use a smaller snapshot or report.");
}

// Bound repeated suite context in serialized results, not just the source file.
export function reportBudget() {
  let remaining = 16 * 1024 ** 2;
  let tests = 0;
  return (path: string[], ...fields: string[]) => {
    remaining -= [...path, ...fields].reduce((sum, field) => sum + field.length, 0);
    if (++tests > 10000 || remaining < 0) complexity("content");
  };
}
