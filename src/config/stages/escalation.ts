import type { EscalationStep, Stage } from '../schema.js';

import { personaEntries } from '../schema.js';

/** The last step whose failure count is reached; undefined before the first one. */
export function escalationStep(
  steps: readonly EscalationStep[] | undefined,
  failures: number
): EscalationStep | undefined {
  return steps?.findLast(step => step.after <= failures);
}

/** The highest failure count a persona of the stage escalates at; 0 when none does. */
export function lastEscalation(stage: Stage): number {
  return Math.max(0, ...personaEntries(stage).flatMap(({ escalate = [] }) => escalate.map(step => step.after)));
}

/** "1: claude sonnet, 3: opus (high)"; the number is the failure count that starts the step. */
export function escalationLabel(steps: readonly EscalationStep[]): string {
  return steps
    .map(({ after, runner, model, effort }) => {
      const settings = [runner, model, effort === undefined ? undefined : `(${effort})`];

      return `${after}: ${settings.filter(setting => setting !== undefined).join(' ')}`;
    })
    .join(', ');
}
