import type { EscalationStep, Persona, RunnerKind } from '../schema.js';

/** What a run passes to the runner; absent fields leave the choice to the runner. */
export interface LaunchModel {
  model?: string;
  effort?: string;
}

/** The runner of a run and what it gets. */
export interface LaunchSettings extends LaunchModel {
  runner: RunnerKind;
  /** The `after` of the escalation step these settings come from. */
  escalatedAfter?: number;
}

const HAS_EFFORT_FLAG: Readonly<Record<RunnerKind, boolean>> = { claude: true, agy: false, ollama: false };

/** effort is set only for low effort on a runner with an effort flag. */
export function launchModel(persona: Pick<Persona, 'lowEffort' | 'model' | 'runner'>, lowEffort: boolean): LaunchModel {
  const chosen = lowEffort ? persona.lowEffort : undefined;
  const model = chosen?.model ?? persona.model;
  const effort = HAS_EFFORT_FLAG[persona.runner] ? chosen?.effort : undefined;

  return { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
}

export function hasEffortFlag(runner: RunnerKind): boolean {
  return HAS_EFFORT_FLAG[runner];
}

/** The persona's settings with the step's over them. A model belongs to its runner, so a new runner drops the persona's. */
export function escalatedLaunch(persona: Pick<Persona, 'model' | 'runner'>, step: EscalationStep): LaunchSettings {
  const { runner = persona.runner, effort } = step;
  const model = step.model ?? (runner === persona.runner ? persona.model : undefined);

  return { runner, ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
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
