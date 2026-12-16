import type { z } from 'zod';

/** A validated value, or a one-line reason it failed validation. */
export type Checked<T> = { ok: false; reason: string } | { ok: true; value: T };

/** reason: one line, "invalid JSON: <message>" or the first zod issue as firstIssue formats it. */
export function parseJson<T>(schema: z.ZodType<T>, raw: string): Checked<T> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { ok: false, reason: `invalid JSON: ${(error as Error).message}` };
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, reason: firstIssue(parsed.error) };
  }

  return { ok: true, value: parsed.data };
}

/** "<path>: <message>" of the first issue, or the bare message when it applies to the whole document. */
export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) {
    return 'unknown problem';
  }
  const where = issuePath(issue.path);

  return where === '' ? issue.message : `${where}: ${issue.message}`;
}

/** Dotted, as `stages.0.name`; empty for the whole document. */
export function issuePath(path: readonly PropertyKey[]): string {
  return path.map(String).join('.');
}
