import type { RunRecord, TaskState } from '../tasks/task-state.js';

import { type Persona, PersonaSchema, type Workflow, WorkflowSchema } from '../config/schema.js';

export const FIXTURE_CREATED_AT = '2026-01-01T00:00:00.000Z';
export const FIXTURE_NOW = '2026-01-02T00:00:00.000Z';

/** Builders for workflows, personas and task states used by engine specs. */
export const EngineFixtures = {
  persona(overrides: Partial<Persona> = {}): Persona {
    return PersonaSchema.parse({ name: 'planner', description: 'Plans', prompt: 'You plan.', ...overrides });
  },

  personasByName(inputs: readonly unknown[]): Map<string, Persona> {
    const personas = inputs.map(input => PersonaSchema.parse(input));

    return new Map(personas.map(persona => [persona.name, persona]));
  },

  /** An unstarted ready task, i.e. one in the queue; queueRank is omitted when undefined. */
  queuedTask(id: string, queueRank?: string, overrides: Partial<TaskState> = {}): TaskState {
    return EngineFixtures.task({
      id,
      status: 'ready',
      runs: [],
      ...(queueRank === undefined ? {} : { queueRank }),
      ...overrides,
    });
  },

  /** A finished run record; defaults: kind 'persona', runId `${stage}-run`, exitCode 0, logPath runs/<runId>.jsonl. */
  run(overrides: Partial<RunRecord> & Pick<RunRecord, 'stage' | 'startedAt'>): RunRecord {
    const runId = overrides.runId ?? `${overrides.stage}-run`;

    return { kind: 'persona', runId, exitCode: 0, logPath: `runs/${runId}.jsonl`, ...overrides };
  },

  /** plan(auto) -> synth(if-needed) -> build(auto) -> review(human, onFail build, maxLoops 2) -> pr(cmd, onFail build) -> cleanup */
  standardWorkflow(): Workflow {
    return EngineFixtures.workflow({
      vars: { deploy: 'echo hi', deployTarget: 'prod', 'slack-channel': '#ops' },
      stages: [
        { name: 'plan', description: 'Plan', persona: 'planner' },
        { name: 'synth', description: 'Synthesize', persona: 'synthesizer', gate: 'if-needed' },
        { name: 'build', description: 'Build', persona: 'builder' },
        { name: 'review', description: 'Review', persona: 'reviewer', gate: 'human', onFail: 'build' },
        { name: 'pr', description: 'Open PR', run: 'gh pr create', onFail: 'build', maxLoops: 1 },
        { name: 'cleanup', description: 'Clean up', action: 'cleanup' },
      ],
    });
  },

  task(overrides: Partial<TaskState> = {}): TaskState {
    return {
      id: 'T-001',
      title: 'Add login',
      kind: 'change',
      branch: 'factory/T-001-add-login',
      worktree: '.factory/worktrees/T-001',
      baseRef: 'abc123',
      stage: 'plan',
      status: 'running',
      setupDone: true,
      loops: {},
      conflictLoops: {},
      cycles: 0,
      inboxCursor: 0,
      runs: [],
      dependsOn: [],
      createdAt: FIXTURE_CREATED_AT,
      updatedAt: FIXTURE_CREATED_AT,
      ...overrides,
    };
  },

  workflow(input: unknown): Workflow {
    return WorkflowSchema.parse(input);
  },
};
