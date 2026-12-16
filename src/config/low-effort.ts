import type { Persona, RunnerKind } from './schema.js';

/** What a run passes to the runner; absent fields leave the choice to the runner. */
export interface LaunchModel {
  model?: string;
  effort?: string;
}

const HAS_EFFORT_FLAG: Readonly<Record<RunnerKind, boolean>> = { claude: true, agy: false };

/** effort is set only for low effort on a runner with an effort flag. */
export function launchModel(persona: Pick<Persona, 'lowEffort' | 'model' | 'runner'>, lowEffort: boolean): LaunchModel {
  const chosen = lowEffort ? persona.lowEffort : undefined;
  const model = chosen?.model ?? persona.model;
  const effort = HAS_EFFORT_FLAG[persona.runner] ? chosen?.effort : undefined;

  return { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
}

/** One line per persona that sets lowEffort.effort on a runner without an effort flag. */
export function lowEffortWarnings(personas: ReadonlyMap<string, Persona>): string[] {
  return [...personas.values()]
    .filter(({ lowEffort, runner }) => lowEffort?.effort !== undefined && !HAS_EFFORT_FLAG[runner])
    .map(
      ({ name, runner }) =>
        `warning: persona "${name}": lowEffort.effort is ignored because ${runner} has no effort flag`
    );
}
