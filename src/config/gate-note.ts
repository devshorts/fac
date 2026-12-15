import { BUILTIN_ENV_NAMES, varEnvName } from './command-env-names.js';

export const PR_NUMBER_PLACEHOLDER = 'FAC_PR_NUMBER';
export const UNKNOWN_PR_NUMBER = '?';

const PLACEHOLDER = /\$\{(FAC_[A-Za-z0-9_]*)\}/g;
const LINE_BREAK_RUN = /[^\S\r\n]*[\r\n]\s*/g;

export interface GateNoteValues {
  /** Output of buildCommandEnv. */
  env: Readonly<Record<string, string>>;
  /** undefined renders as UNKNOWN_PR_NUMBER. */
  prNumber: number | undefined;
}

/** Distinct names in `${FAC_...}` placeholders, first-appearance order. A bare $FAC_X is literal text. */
export function gateNotePlaceholders(template: string): string[] {
  const names = [...template.matchAll(PLACEHOLDER)].map((match) => match[1] ?? '');
  return [...new Set(names)];
}

/** Names that are neither built-in, FAC_PR_NUMBER, nor the FAC_VAR_ name of a key of vars. */
export function unknownGateNotePlaceholders(template: string, vars: Readonly<Record<string, string>>): string[] {
  const known = new Set<string>([...BUILTIN_ENV_NAMES, PR_NUMBER_PLACEHOLDER, ...Object.keys(vars).map(varEnvName)]);
  return gateNotePlaceholders(template).filter((name) => !known.has(name));
}

export function usesPrNumber(template: string): boolean {
  return gateNotePlaceholders(template).includes(PR_NUMBER_PLACEHOLDER);
}

function placeholderValue(name: string, values: GateNoteValues): string | undefined {
  if (name === PR_NUMBER_PLACEHOLDER) {
    return values.prNumber === undefined ? UNKNOWN_PR_NUMBER : String(values.prNumber);
  }
  return values.env[name];
}

/** Substitutes known placeholders; any other ${...} text is left as written. Line breaks inside substituted values
 * collapse to one space, so the note stays one line (task titles and var values may hold newlines). */
export function renderGateNote(template: string, values: GateNoteValues): string {
  return template.replace(PLACEHOLDER, (placeholder, name: string) => {
    const value = placeholderValue(name, values);
    return value === undefined ? placeholder : value.replace(LINE_BREAK_RUN, ' ');
  });
}
