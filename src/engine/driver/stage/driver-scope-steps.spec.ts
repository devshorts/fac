import fs from 'node:fs';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { ScopeStep } from '../../../config/scopes/scope-file.js';
import type { TaskState } from '../../../tasks/task-state.js';
import type { PersonaInput, WorkflowInput } from '../../../testing/temp-repo.js';

import { DriverHarness } from '../../../testing/driver-harness.js';
import { SCOPE_FOLDERS, SCOPE_HOOKS, ScopeFixture } from '../../../testing/scope-fixture.js';

const { outer, inner, unrelated } = SCOPE_FOLDERS;
const { late } = SCOPE_HOOKS;

const PLAN = { name: 'plan', description: 'Plan', persona: 'planner' };
const BUILD = { name: 'build', description: 'Build', persona: 'builder' };
const HOOK = { name: late, description: 'Scope steps', hook: true as const };

const PERSONAS: PersonaInput[] = [
  { name: 'planner', description: 'Plans', prompt: 'You plan.', writes: ['plan.md'] },
  { name: 'builder', description: 'Builds', prompt: 'You build.', permissions: 'full' },
  { name: 'critic', description: 'Judges', prompt: 'You judge.', permissions: 'task-files' },
];

/** Waits up to 5 s for the other step's file, so the step passes only when both run at once. */
function meetCommand(own: string, other: string): string {
  const dir = '"$FAC_TASK_DIR"';

  return [
    `touch ${dir}/${own}.started`,
    'i=0',
    `while [ ! -f ${dir}/${other}.started ]; do i=$((i+1)); [ $i -gt 50 ] && exit 1; sleep 0.1; done`,
  ].join('; ');
}

/** A repo whose workflow plans, builds and then reaches the hook stage, and whose plan picks the task's scopes. */
class StepDriver {
  readonly h: DriverHarness;

  constructor(input: { files: Record<string, string>; stages?: WorkflowInput['stages'] }) {
    this.h = DriverHarness.create({
      workflow: { plannedFilesIn: 'plan.md', stages: input.stages ?? [PLAN, BUILD, HOOK] },
      personas: PERSONAS,
    });

    onTestFinished(() => this.h.dispose());

    this.h.repo.commitIn(this.h.repo.root, {
      files: { 'README.md': 'scoped\n', ...input.files },
      message: 'add scopes',
    });
  }

  driverLog(task: TaskState): string {
    return fs.readFileSync(this.h.repo.paths.driverLogFile(task.id), 'utf8');
  }

  /** Queues a planner run whose plan names `file`, then `builds` builder runs. */
  plan(file: string, builds = 1): void {
    this.h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': `Change \`${file}\`.\n` } }] });
    this.say(builds);
  }

  prompt(run: number): string {
    const request = this.h.runner.runs[run]?.request;
    if (request === undefined) {
      throw new Error(`run ${run} did not start`);
    }

    return `${request.systemPrompt}\n${request.firstMessage}`;
  }

  say(times = 1): void {
    this.h.runner.enqueue(...Array.from({ length: times }, () => ({ turns: [{ text: 'Done.' }] })));
  }
}

function steps(...entries: ScopeStep[]): { steps: ScopeStep[] } {
  return { steps: entries };
}

describe('scope steps at a hook stage', () => {
  it('runs a command step at the root of the worktree with the FAC_* variables', async () => {
    const where = 'echo "$FAC_TASK_ID $(pwd -P)" > "$FAC_TASK_DIR/where"';
    const scoped = new StepDriver({ files: ScopeFixture.files(inner, steps({ hook: late, run: where })) });
    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`);

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(scoped.h.taskFile(task.id, 'where')).toBe(`${task.id} ${fs.realpathSync(scoped.h.worktreePath(task))}\n`);
  });

  it('runs the steps of nested scopes at once and passes when all pass', async () => {
    const scoped = new StepDriver({
      files: {
        ...ScopeFixture.files(outer, steps({ hook: late, run: meetCommand('outer', 'inner') })),
        ...ScopeFixture.files(inner, steps({ hook: late, run: meetCommand('inner', 'outer') })),
      },
    });

    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`);

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');

    expect(done.runs.filter(run => run.stage === late).map(run => [run.kind, run.exitCode])).toEqual([
      ['command', 0],
      ['command', 0],
    ]);
  });

  it('fails the stage when one step fails, after every step has run, and names its scope and hook point', async () => {
    const scoped = new StepDriver({
      files: {
        ...ScopeFixture.files(outer, steps({ hook: late, run: 'touch "$FAC_TASK_DIR/outer-ran"' })),
        ...ScopeFixture.files(inner, steps({ hook: late, run: 'exit 1' })),
      },
    });

    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`);

    const done = await scoped.h.drive(task.id);

    expect(done).toMatchObject({ status: 'blocked', note: `${inner} at ${late}: command exited with code 1` });
    expect(scoped.h.taskFile(task.id, 'outer-ran')).toBe('');
    expect(scoped.driverLog(task)).toContain(`scope step ${inner} at ${late} failed: command exited with code 1`);
  });

  it('loops a failing step back to onFail like a failing stage', async () => {
    const scoped = new StepDriver({
      files: ScopeFixture.files(inner, steps({ hook: late, run: 'exit 1' })),
      stages: [PLAN, BUILD, { ...HOOK, onFail: 'build', maxLoops: 1 }],
    });

    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`, 2);

    const done = await scoped.h.drive(task.id);

    const reason = `${inner} at ${late}: command exited with code 1`;
    expect(done).toMatchObject({ status: 'blocked', note: `${reason} (failed 2 times)` });
    expect(scoped.h.runner.runs).toHaveLength(3);
    expect(scoped.prompt(2)).toContain(reason);
  });

  it('runs a persona step with the docs of the scopes that name it and no others', async () => {
    const scoped = new StepDriver({
      files: {
        ...ScopeFixture.files(outer, { docs: { 'doc.md': 'outer facts\n' } }),
        ...ScopeFixture.files(inner, {
          docs: { 'doc.md': 'inner facts\n' },
          ...steps({ hook: late, persona: 'critic' }),
        }),
        ...ScopeFixture.files(unrelated, {
          docs: { 'doc.md': 'unrelated facts\n' },
          ...steps({ hook: late, persona: 'critic' }),
        }),
      },
    });

    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`, 2);

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.runs.findLast(run => run.stage === late)).toMatchObject({ kind: 'persona', persona: 'critic' });
    expect(scoped.prompt(2)).toContain('inner facts');
    expect(scoped.prompt(2)).not.toContain('outer facts');
    expect(scoped.prompt(2)).not.toContain('unrelated facts');
  });

  it('passes through the hook stage when no touched scope has a step there', async () => {
    const scoped = new StepDriver({
      files: {
        ...ScopeFixture.files(inner, steps({ hook: late, run: 'exit 1' })),
        ...ScopeFixture.files(unrelated),
      },
    });

    const task = scoped.h.newTask();
    scoped.plan(`${unrelated}/x.ts`);

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.runs.filter(run => run.stage === late).map(run => run.kind)).toEqual(['skipped']);
    expect(scoped.h.runner.runs).toHaveLength(2);
  });
});
