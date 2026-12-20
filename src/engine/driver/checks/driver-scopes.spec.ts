import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';
import type { PersonaInput, WorkflowInput } from '../../../testing/temp-repo.js';

import { DriverHarness } from '../../../testing/driver-harness.js';
import { SCOPE_FOLDERS, ScopeFixture } from '../../../testing/scope-fixture.js';

const { outer, inner, unrelated } = SCOPE_FOLDERS;

const PLAN = { name: 'plan', description: 'Plan', persona: 'planner' };
const BUILD = { name: 'build', description: 'Build', persona: 'builder' };
const PRINT_CHECK = { name: 'print', description: 'Print', run: 'printf %s "$FAC_VAR_CHECK" > "$FAC_TASK_DIR/check"' };

const PERSONAS: PersonaInput[] = [
  { name: 'planner', description: 'Plans', prompt: 'You plan.', writes: ['plan.md'] },
  { name: 'builder', description: 'Builds', prompt: 'You build.', permissions: 'full' },
  { name: 'reader', description: 'Reads', prompt: 'You read.', permissions: 'task-files', runsCheck: true },
  { name: 'critic', description: 'Judges', prompt: 'You judge.', permissions: 'task-files' },
];

/** A repo whose workflow picks early scopes from plan.md and whose `fac` writes its arguments to fac-calls. */
class ScopedDriver {
  readonly h: DriverHarness;

  constructor(input: { files: Record<string, string>; stages: WorkflowInput['stages']; check?: string }) {
    const vars: Record<string, string> = input.check === undefined ? {} : { check: input.check };

    this.h = DriverHarness.create({
      workflow: { plannedFilesIn: 'plan.md', vars, stages: input.stages },
      personas: PERSONAS,
      cliArgv: ['sh', '-c', 'echo "$@" >> "$FAC_TASK_DIR/fac-calls"', 'fac'],
    });

    onTestFinished(() => this.h.dispose());

    this.h.repo.commitIn(this.h.repo.root, {
      files: { 'README.md': 'scoped\n', ...input.files },
      message: 'add scopes',
    });
  }

  /** What the commands ran `fac` with, one line per run. */
  facCalls(task: TaskState): string | undefined {
    return this.h.taskFile(task.id, 'fac-calls');
  }

  /** Queues a planner run whose plan names `file`. */
  plan(file: string): void {
    this.h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': `Change \`${file}\`.\n` } }] });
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

describe('the scopes of a task', () => {
  it('gives each persona stage the docs of the touched scopes, outermost first', async () => {
    const scoped = new ScopedDriver({
      files: {
        ...ScopeFixture.files(inner, { docs: { 'doc.md': 'inner facts\n' } }),
        ...ScopeFixture.files(outer, { docs: { 'doc.md': 'outer facts\n' } }),
        ...ScopeFixture.files(unrelated, { docs: { 'doc.md': 'unrelated facts\n' } }),
      },
      stages: [
        PLAN,
        BUILD,
        { name: 'review', description: 'Review', personas: [{ persona: 'reader' }, { persona: 'critic' }] },
      ],
    });

    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`);
    scoped.say(3);

    const done = await scoped.h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', scopes: [outer, inner] });
    expect(scoped.prompt(0)).not.toContain('facts');

    for (const run of [1, 2, 3]) {
      const prompt = scoped.prompt(run);
      expect(prompt).toContain(`${outer}/doc.md`);
      expect(prompt.indexOf('outer facts')).toBeGreaterThan(-1);
      expect(prompt.indexOf('inner facts')).toBeGreaterThan(prompt.indexOf('outer facts'));
      expect(prompt).not.toContain('unrelated facts');
    }
  });

  it('follows the real change once the branch has one, and forgets scopes it no longer touches', async () => {
    const scoped = new ScopedDriver({
      files: { ...ScopeFixture.files(inner), ...ScopeFixture.files(unrelated) },
      stages: [
        PLAN,
        { name: 'stray', description: 'Stray', run: `echo x > ${unrelated}/x.ts` },
        { name: 'look', description: 'Look', run: 'cp "$FAC_TASK_DIR/state.yaml" "$FAC_TASK_DIR/stray.yaml"' },
        { name: 'undo', description: 'Undo', run: `mv ${unrelated}/x.ts x.ts` },
        { name: 'end', description: 'End', run: 'true' },
      ],
    });

    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`);

    const done = await scoped.h.drive(task.id);

    expect(scoped.h.taskFile(task.id, 'stray.yaml')).toContain(`scopes:\n  - ${unrelated}\n`);
    expect(done.status).toBe('done');
    expect(done).not.toHaveProperty('scopes');
  });

  it.each([inner, unrelated])(
    'shows the scope command to a persona and runs it in a command stage for %s',
    async folder => {
      const scoped = new ScopedDriver({
        files: ScopeFixture.files(folder, { checks: ['make test'] }),
        check: 'true',
        stages: [PLAN, BUILD, { name: 'check', description: 'Check', run: 'sh -c "$FAC_VAR_CHECK"' }],
      });

      const task = scoped.h.newTask();
      scoped.plan(`${folder}/x.ts`);
      scoped.say();

      const done = await scoped.h.drive(task.id);

      expect(done.status).toBe('done');
      expect(scoped.prompt(1)).toMatch(/FAC_VAR_CHECK=true && .* check-scopes T-001/);
      expect(scoped.facCalls(task)).toBe('check-scopes T-001\n');
    }
  );

  it('runs the scope command when the only touched scope is skipped, so that its warning shows', async () => {
    const scoped = new ScopedDriver({
      files: ScopeFixture.rawFile(inner, 'gate: human\n'),
      stages: [PLAN, { name: 'check', description: 'Check', run: 'sh -c "$FAC_VAR_CHECK"' }],
    });

    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`);

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done).not.toHaveProperty('scopes');
    expect(scoped.facCalls(task)).toBe('check-scopes T-001\n');
  });

  it('keeps FAC_VAR_CHECK in a command stage when the touched scopes have no checks', async () => {
    const scoped = new ScopedDriver({
      files: ScopeFixture.files(inner, { docs: { 'doc.md': 'facts\n' } }),
      check: 'true',
      stages: [PLAN, PRINT_CHECK],
    });

    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`);

    const done = await scoped.h.drive(task.id);

    expect(done.scopes).toEqual([inner]);
    expect(scoped.h.taskFile(task.id, 'check')).toBe('true');
  });

  it('keeps check-scopes out of a command stage that touches no scope with checks', async () => {
    const scoped = new ScopedDriver({
      files: ScopeFixture.files(unrelated, { checks: ['make test'] }),
      check: 'true',
      stages: [PLAN, PRINT_CHECK],
    });

    const task = scoped.h.newTask();
    scoped.plan('README.md');

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(scoped.h.taskFile(task.id, 'check')).toBe('true');
  });

  it('gives the builder the scope command without a plan', async () => {
    const scoped = new ScopedDriver({
      files: ScopeFixture.files(inner, { checks: ['make test'] }),
      check: 'true',
      stages: [BUILD],
    });

    const task = scoped.h.newTask();
    scoped.say();

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(scoped.prompt(0)).toMatch(/FAC_VAR_CHECK=true && .* check-scopes T-001/);
  });

  it('gives a persona without full permissions vars.check alone', async () => {
    const scoped = new ScopedDriver({
      files: ScopeFixture.files(inner, { checks: ['make test'] }),
      check: 'true',
      stages: [PLAN, { name: 'review', description: 'Review', personas: [{ persona: 'reader' }] }],
    });

    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`);
    scoped.say();

    await scoped.h.drive(task.id);

    expect(scoped.prompt(1)).toMatch(/FAC_VAR_CHECK=true$/m);
    expect(scoped.prompt(1)).not.toContain('check-scopes');
  });

  it('gives a persona with permissions task-files the root check alone', async () => {
    const scoped = new ScopedDriver({
      files: ScopeFixture.files(inner, { checks: ['make test'] }),
      check: 'true',
      stages: [PLAN, { name: 'read', description: 'Read', persona: 'reader' }],
    });

    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`);
    scoped.say();

    const done = await scoped.h.drive(task.id);

    expect(done.scopes).toEqual([inner]);
    expect(scoped.prompt(1)).toMatch(/FAC_VAR_CHECK=true$/m);
  });

  it('records nothing and keeps FAC_VAR_CHECK in a repo without scope files', async () => {
    const scoped = new ScopedDriver({ files: {}, check: 'true', stages: [PLAN, BUILD] });
    const task = scoped.h.newTask();
    scoped.plan(`${inner}/x.ts`);
    scoped.say();

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done).not.toHaveProperty('scopes');
    expect(scoped.prompt(1)).toMatch(/FAC_VAR_CHECK=true$/m);
  });

  it('fails the next stage with the file and the key when the task breaks a scope file', async () => {
    const scoped = new ScopedDriver({
      files: ScopeFixture.files(inner),
      stages: [
        { name: 'break', description: 'Break', run: `echo 'gate: human' > ${inner}/.factory/scope.yaml` },
        BUILD,
      ],
    });

    const task = scoped.h.newTask();

    const failed = await scoped.h.drive(task.id);

    expect(failed).toMatchObject({ status: 'failed', stage: 'build' });
    expect(failed.note).toContain(`${inner}/.factory/scope.yaml: Unrecognized key: "gate"`);
    expect(scoped.h.runner.runs).toHaveLength(0);
    expect(fs.existsSync(path.join(scoped.h.worktreePath(task), inner))).toBe(true);
  });
});
