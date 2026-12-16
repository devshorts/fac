import type { RunRecord } from '../tasks/task-state.js';

/** 'sonnet', 'sonnet (low)', 'default' or 'default (low)'; undefined unless the run is a persona's. */
export function runModelLabel({
  kind,
  model,
  effort,
}: Pick<RunRecord, 'effort' | 'kind' | 'model'>): string | undefined {
  if (kind !== 'persona') {
    return undefined;
  }
  const name = model ?? 'default';

  return effort === undefined ? name : `${name} (${effort})`;
}
