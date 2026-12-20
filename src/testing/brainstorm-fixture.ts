import { onTestFinished } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';
import type { ScriptedRun, ScriptedTurn } from './fake-runner.js';
import type { WorkflowInput } from './temp-repo.js';

import { DriverHarness } from './driver-harness.js';

const COOKS = { prep: 'peeler', cook: 'chef', plate: 'waiter' } as const;
type CookedStage = keyof typeof COOKS;

type PersonaStageInput = Extract<WorkflowInput['stages'][number], { persona: string }>;

/** A stage whose persona owes `<stage>.md`. */
function cooked(name: CookedStage, fields: Partial<PersonaStageInput> = {}): PersonaStageInput {
  return { name, description: `Do ${name}`, persona: COOKS[name], ...fields };
}

export interface BrainstormFixtureOptions {
  /** Fields of the cook stage; defaults to the brainstorm stop. */
  cook?: Partial<PersonaStageInput>;
  maxParallel?: number;
  limits?: WorkflowInput['limits'];
}

/** prep -> cook (the brainstorm stop) -> plate, each a persona that writes `<stage>.md`. */
export class BrainstormFixture {
  readonly h: DriverHarness;

  constructor(options: BrainstormFixtureOptions = {}) {
    this.h = DriverHarness.create({
      workflow: {
        maxParallel: options.maxParallel,
        limits: options.limits,
        stages: [cooked('prep'), cooked('cook', options.cook ?? { brainstormStop: true }), cooked('plate')],
      },
      personas: Object.entries(COOKS).map(([stage, name]) => ({
        name,
        description: `Does ${stage}`,
        prompt: `You ${stage}.`,
        writes: [`${stage}.md`],
      })),
    });

    onTestFinished(() => this.h.dispose());
  }

  /** A run that writes the stage's file; `turn` overrides its one turn. */
  static run(stage: CookedStage, turn: Partial<ScriptedTurn> = {}): ScriptedRun {
    return { turns: [{ text: 'Done.', files: { [`${stage}.md`]: `# ${stage}` }, ...turn }] };
  }

  /** Ends the brainstorm through the app, then drives the task until it rests. */
  end(task: TaskState): Promise<TaskState> {
    this.h.app.setBrainstorm(task.id, false);

    return this.h.drive(task.id);
  }

  /** A task created in brainstorm mode, driven through prep and cook until it holds. */
  async heldAtCook(): Promise<TaskState> {
    const task = this.newBrainstorm();
    this.h.runner.enqueue(BrainstormFixture.run('prep'), BrainstormFixture.run('cook'));

    return this.h.drive(task.id);
  }

  /** A task created in brainstorm mode and held in the queue, so nothing auto-starts it. */
  newBrainstorm(): TaskState {
    return this.h.app.newTask({
      title: 'New dish',
      brief: 'Something warm.',
      after: [],
      hold: { source: 'cli' },
      brainstorm: true,
    }).task;
  }

  /** The stage of each run, oldest first. */
  stagesRun(task: TaskState): string[] {
    return task.runs.map(run => run.stage);
  }

  /** Sends a message through the app and drives the task while its agent answers with `turn`. */
  async talk(task: TaskState, text: string, turn: ScriptedTurn): Promise<TaskState> {
    this.h.runner.enqueue({ turns: [turn] });
    this.h.app.say(task.id, text);

    return this.h.drive(task.id);
  }
}
