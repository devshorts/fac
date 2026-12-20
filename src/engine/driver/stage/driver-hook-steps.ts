import type { HookStage, PersonaGroupStage } from '../../../config/schema.js';
import type { Scope } from '../../../config/scopes/scope-file.js';
import type { StageResult } from '../../engine-contracts.js';
import type { DriverLog } from '../driver-log.js';
import type { StageRun } from './driver-stage-run.js';

import { nextRound } from '../../../tasks/latest-round.js';
import { type JudgedPersonaRuns } from '../personas/driver-judged-persona-runs.js';
import { RunChannelFan } from '../personas/driver-run-channel-fan.js';
import { combinePersonaResults, type PersonaOutcome, type PersonaResult } from '../personas/persona-results.js';

/** One run at a hook stage: a command of one scope, or a persona that one or more scopes name. */
export type HookRun =
  | { kind: 'command'; folders: readonly string[]; command: string }
  | { kind: 'persona'; folders: readonly string[]; persona: string; scopes: readonly Scope[] };

/** In scope order (parents first); a persona appears once, at its first scope, since runs are keyed by persona name. */
export function hookRuns(hook: string, scopes: readonly Scope[]): HookRun[] {
  const runs: HookRun[] = [];
  const personas = new Map<string, { folders: string[]; scopes: Scope[] }>();

  for (const scope of scopes) {
    for (const step of scope.steps.filter(candidate => candidate.hook === hook)) {
      if ('run' in step) {
        runs.push({ kind: 'command', folders: [scope.folder], command: step.run });
        continue;
      }

      const named = personas.get(step.persona);
      if (named === undefined) {
        const run = { kind: 'persona' as const, persona: step.persona, folders: [scope.folder], scopes: [scope] };
        personas.set(step.persona, run);
        runs.push(run);
      } else if (!named.scopes.includes(scope)) {
        named.folders.push(scope.folder);
        named.scopes.push(scope);
      }
    }
  }

  return runs;
}

/** "a/b at pre-merge"; several folders joined with ", ". */
export function hookStepLabel(folders: readonly string[], hook: string): string {
  return `${folders.join(', ')} at ${hook}`;
}

export interface HookStepsDeps {
  judgedRuns: Pick<JudgedPersonaRuns, 'run'>;
  /** Runs one command step in the task worktree as a command stage would. */
  runCommand: (command: string, run: StageRun) => Promise<PersonaOutcome>;
  log: Pick<DriverLog, 'write'>;
}

/**
 * Runs the steps that the touched scopes attach to a hook stage, all at once, and folds their results as a persona
 * group's. A failing step's reason starts with its scope and hook point, which also go to driver.log.
 */
export class HookSteps {
  constructor(private readonly deps: HookStepsDeps) {}

  /** undefined when no touched scope has a step at the hook. */
  async run(stage: HookStage, run: StageRun): Promise<StageResult | undefined> {
    const runs = hookRuns(stage.name, run.touched.scopes);
    if (runs.length === 0) {
      return undefined;
    }
    const round = nextRound(run.record.state.runs, stage.name);

    const results = await RunChannelFan.runAll(run.channel, runs, async (hookRun, channel) => {
      const label = hookStepLabel(hookRun.folders, stage.name);
      const result = await this.runStep({ stage, hookRun, round }, { ...run, channel });

      return { ...result, result: this.labelled(result.result, { label, taskId: run.record.taskId }) };
    });

    return combinePersonaResults(results);
  }

  private labelled(result: PersonaOutcome, input: { label: string; taskId: string }): PersonaOutcome {
    if (result.kind !== 'fail' && result.kind !== 'blocked' && result.kind !== 'error') {
      return result;
    }
    this.deps.log.write(input.taskId, `scope step ${input.label} failed: ${result.reason}`);

    return { ...result, reason: `${input.label}: ${result.reason}` };
  }

  /** A step fac cannot start counts as an error of that step, so the results of the others still count. */
  private async runStep(
    input: { stage: HookStage; hookRun: HookRun; round: number },
    run: StageRun
  ): Promise<PersonaResult> {
    const { stage, hookRun, round } = input;
    try {
      if (hookRun.kind === 'command') {
        return { result: await this.deps.runCommand(hookRun.command, run), written: undefined };
      }

      const { hook: _hook, ...common } = stage;
      const group: PersonaGroupStage = { ...common, personas: [{ persona: hookRun.persona }] };

      return await this.deps.judgedRuns.run(
        { stage: group, entry: { persona: hookRun.persona }, round },
        { ...run, touched: { ...run.touched, scopes: hookRun.scopes, skipped: [] } }
      );
    } catch (error) {
      return { result: { kind: 'error', reason: (error as Error).message }, written: undefined };
    }
  }
}
