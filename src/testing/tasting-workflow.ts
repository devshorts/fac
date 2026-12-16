import { onTestFinished } from 'vitest';

import type { FactoryConfig } from '../config/schema.js';
import type { TaskState } from '../tasks/task-state.js';
import type { ScriptedRun, ScriptedTurn } from './fake-runner.js';
import type { PersonaInput, TempRepoInput, WorkflowInput } from './temp-repo.js';

import { DriverHarness } from './driver-harness.js';
import { EngineFixtures } from './engine-fixtures.js';

export type Taster = 'heat' | 'salt' | 'sour';

type StageInput = WorkflowInput['stages'][number];
type EntryInput = Extract<StageInput, { personas: unknown }>['personas'][number];

/** The order the `taste` stage lists its personas in. */
const TASTERS: readonly Taster[] = ['salt', 'heat', 'sour'];

export interface TastingOptions {
  /** Merged into each taster's entry of the `taste` stage. */
  entries?: Partial<Record<Taster, Partial<EntryInput>>>;
  /** Merged into each taster's persona file. */
  personas?: Partial<Record<Taster, Partial<PersonaInput>>>;
  vars?: WorkflowInput['vars'];
}

export interface TasteOptions extends Omit<ScriptedRun, 'turns'> {
  /** Default PASS. */
  verdict?: 'FAIL' | 'PASS';
  /** What the taster's file says; default `<taster> notes`. */
  notes?: string;
  during?: ScriptedTurn['during'];
}

/**
 * cook (chef) -> taste (salt writes salt.md, heat writes heat.md, sour's final message becomes sour.md; each gives a
 * verdict; onFail cook, maxLoops 1) -> plate (command) -> serve (waiter).
 */
export class TastingWorkflow {
  constructor(private readonly options: TastingOptions = {}) {}

  static cook(turn: Partial<ScriptedTurn> = {}): ScriptedRun {
    return { turns: [{ text: 'Cooked.', ...turn }] };
  }

  /** Drives a new task until salt crashes, so it rests as failed at `taste` with a run of every taster. */
  static async failedTask(h: DriverHarness): Promise<TaskState> {
    const task = h.newTask();
    h.runner.enqueue(TastingWorkflow.cook(), ...TastingWorkflow.tasteRound({ salt: { exitCode: 2 } }));
    const failed = await h.drive(task.id);
    if (failed.status !== 'failed') {
      throw new Error(`expected failed, got ${failed.status}`);
    }

    return failed;
  }

  /** A harness over a repo with this workflow, disposed when the test ends. */
  static harness(options: TastingOptions = {}): DriverHarness {
    const h = DriverHarness.create(new TastingWorkflow(options).input());

    onTestFinished(() => {
      h.dispose();
    });

    return h;
  }

  static serve(): ScriptedRun {
    return { turns: [{ text: 'Served.' }] };
  }

  static taste(taster: Taster, options: TasteOptions = {}): ScriptedRun {
    const { verdict = 'PASS', notes = `${taster} notes`, during, ...run } = options;
    const signal = `VERDICT: ${verdict}`;

    const turn: ScriptedTurn =
      taster === 'sour'
        ? { text: `${notes}\n${signal}`, during }
        : { text: `Tasted.\n${signal}`, files: { [`${taster}.md`]: notes }, during };

    return { ...run, turns: [turn] };
  }

  /** One round of the `taste` stage: a run per taster, in list order. */
  static tasteRound(options: Partial<Record<Taster, TasteOptions>> = {}): ScriptedRun[] {
    return TASTERS.map(taster => TastingWorkflow.taste(taster, options[taster]));
  }

  config(): FactoryConfig {
    const { workflow, personas } = this.input();

    return {
      workflow: EngineFixtures.workflow(workflow),
      personas: EngineFixtures.personasByName(personas),
      contextDocs: [],
      localNotes: new Map(),
    };
  }

  private input(): TempRepoInput {
    return { workflow: this.workflow(), personas: this.personas() };
  }

  private personas(): PersonaInput[] {
    const { salt, heat, sour } = this.options.personas ?? {};

    return [
      { name: 'chef', description: 'Cooks', prompt: 'You cook.' },
      { name: 'salt', description: 'Checks salt', prompt: 'Salt.', verdict: true, writes: ['salt.md'], ...salt },
      { name: 'heat', description: 'Checks heat', prompt: 'Heat.', verdict: true, writes: ['heat.md'], ...heat },
      { name: 'sour', description: 'Checks acid', prompt: 'Acid.', verdict: true, captureTo: 'sour.md', ...sour },
      { name: 'waiter', description: 'Serves', prompt: 'You serve.' },
    ];
  }

  private workflow(): WorkflowInput {
    const { entries, vars } = this.options;

    return {
      vars,
      stages: [
        { name: 'cook', description: 'Cook the dish', persona: 'chef' },
        {
          name: 'taste',
          description: 'Taste the dish',
          personas: TASTERS.map(persona => ({ persona, ...entries?.[persona] })),
          onFail: 'cook',
          maxLoops: 1,
        },
        { name: 'plate', description: 'Plate the dish', run: 'true' },
        { name: 'serve', description: 'Serve the dish', persona: 'waiter' },
      ],
    };
  }
}
