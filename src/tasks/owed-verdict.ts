import type { Persona } from '../config/schema.js';
import type { RunRecord } from './task-state.js';

/** A persona that owes a verdict fails without a pass; the verdict of any other persona decides nothing. */
export function failsOwedVerdict(persona: Pick<Persona, 'verdict'>, verdict: RunRecord['verdict']): boolean {
  return persona.verdict && verdict !== 'pass';
}
