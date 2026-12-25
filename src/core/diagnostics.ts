import type { Diagnostic, Result } from "./types.js";

class InputError extends Error {
  constructor(readonly diagnostic: Diagnostic) {
    super(diagnostic.message);
  }
}

export function reject(field: string, code: string, message: string,
                       location: Pick<Diagnostic, "line" | "column"> = {}): never {
  throw new InputError({ field, code, message, ...location });
}

export function analyze<T>(operation: (warnings: Diagnostic[]) => T): Result<T> {
  const warnings: Diagnostic[] = [];
  try {
    return { ok: true, value: operation(warnings), warnings };
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return { ok: false, diagnostics: [error.diagnostic] };
  }
}

export function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

// Strip only terminal color/style sequences. Other XML control errors stay visible.
export function stripColors(text: string): string {
  return text.replace(/\x1b\[[0-9;:]*m/g, "");
}
