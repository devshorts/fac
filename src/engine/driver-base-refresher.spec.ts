import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';
import { DriverHarness } from '../testing/driver-harness.js';
import type { PersonaInput, WorkflowInput } from '../testing/temp-repo.js';

const PERSONAS: PersonaInput[] = [{ name: 'planner', description: 'Plans', writes: ['plan.md'], prompt: 'You plan.' }];

const planStage = { name: 'plan', description: 'Plan', persona: 'planner', gate: 'human' as const };
const buildStage = {
  name: 'build',
  description: 'Record the commit and base the stage sees',
  run: 'git rev-parse HEAD > "$FAC_TASK_DIR/head.txt"; echo "$FAC_BASE_REF" > "$FAC_TASK_DIR/base.txt"',
};
const cleanupStage = { name: 'cleanup', description: 'Clean up', action: 'cleanup' as const };

/** Logs outside the worktree, which must stay clean for the branch to move. */
const SETUP = 'git rev-parse HEAD >> "$FAC_TASK_DIR/setup.log"';

const planRun = { turns: [{ text: 'Planned.', files: { 'plan.md': '# Plan' } }] };

const harnesses: DriverHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach((created) => created.dispose());
});

function harness(workflow: WorkflowInput): DriverHarness {
  const created = DriverHarness.create({ workflow, personas: PERSONAS });
  harnesses.push(created);
  return created;
}

function harnessWithOrigin(workflow: WorkflowInput): DriverHarness {
  const created = harness(workflow);
  created.repo.addBareOrigin();
  return created;
}

/** Commits on origin's main and returns the new commit. */
function advanceOrigin(h: DriverHarness): string {
  h.repo.advanceOriginMain({ files: { 'other.txt': 'other task\n' }, message: 'other task' });
  return h.repo.originGit('rev-parse', 'main');
}

function worktreeOf(h: DriverHarness, task: TaskState): string {
  return h.repo.paths.absolute(task.worktree);
}

function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function runKinds(task: TaskState): string[] {
  return task.runs.map((run) => run.kind);
}

describe('BaseRefresher on an untouched branch', () => {
  it("runs a queued task's first stage on the newest origin commit", async () => {
    const h = harnessWithOrigin({ stages: [planStage] });
    const task = h.newTask();
    const newest = advanceOrigin(h);
    const seen: string[] = [];
    const during = () => void seen.push(gitIn(worktreeOf(h, task), 'rev-parse', 'HEAD'), h.task(task.id).baseRef);
    h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': '# Plan' }, during }] });

    const gated = await h.drive(task.id);

    expect(gated).toMatchObject({ status: 'awaiting_gate', baseRef: newest });
    expect(seen).toEqual([newest, newest]);
    expect(gitIn(worktreeOf(h, task), 'branch', '--show-current')).toBe(task.branch);
    expect(h.taskFile(task.id, 'driver.log')).toMatch(
      new RegExp(`^\\S+Z moved ${task.branch} from ${task.baseRef} to ${newest} \\(origin/main\\)\\n$`),
    );
  });

  it('builds on the newest origin commit after a wait at the plan gate', async () => {
    const h = harnessWithOrigin({ stages: [planStage, buildStage] });
    const task = h.newTask();
    h.runner.enqueue(planRun);
    await h.drive(task.id);
    const newest = advanceOrigin(h);

    h.app.approve(task.id);
    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', baseRef: newest });
    expect(h.taskFile(task.id, 'head.txt')).toBe(`${newest}\n`);
    expect(h.taskFile(task.id, 'base.txt')).toBe(`${newest}\n`);
  });
});

describe('BaseRefresher and setup', () => {
  it('runs setup again when the branch moves after setup', async () => {
    const h = harnessWithOrigin({ setup: SETUP, stages: [planStage, buildStage] });
    const task = h.newTask();
    h.runner.enqueue(planRun);
    await h.drive(task.id);
    const newest = advanceOrigin(h);

    h.app.approve(task.id);
    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', setupDone: true });
    expect(runKinds(done)).toEqual(['setup', 'persona', 'setup', 'command']);
    expect(h.taskFile(task.id, 'setup.log')).toBe(`${task.baseRef}\n${newest}\n`);
  });

  it('runs setup once when the branch moves before the first setup', async () => {
    const h = harnessWithOrigin({ setup: SETUP, stages: [buildStage, { ...buildStage, name: 'polish' }] });
    const task = h.newTask();
    const newest = advanceOrigin(h);

    const done = await h.drive(task.id);

    expect(runKinds(done)).toEqual(['setup', 'command', 'command']);
    expect(h.taskFile(task.id, 'setup.log')).toBe(`${newest}\n`);
  });

  it('does not repeat setup when origin has not moved', async () => {
    const h = harnessWithOrigin({ setup: SETUP, stages: [planStage, buildStage] });
    const task = h.newTask();
    h.runner.enqueue(planRun);
    await h.drive(task.id);

    h.app.approve(task.id);
    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', baseRef: task.baseRef });
    expect(runKinds(done)).toEqual(['setup', 'persona', 'command']);
  });

  it('resumes the planner session with the reply when the branch moves before a revision', async () => {
    const message = JSON.stringify({ type: 'message', text: 'keep it short', at: '2026-01-01T00:00:00.000Z' });
    const messageOnSecondRun = `if [ "$(wc -l < "$FAC_TASK_DIR/setup.log")" -eq 2 ]; then echo '${message}' >> "$FAC_TASK_DIR/inbox.jsonl"; fi`;
    const h = harnessWithOrigin({ setup: `${SETUP}; ${messageOnSecondRun}`, stages: [planStage] });
    const task = h.newTask();
    h.runner.enqueue(planRun, planRun);
    await h.drive(task.id);
    advanceOrigin(h);

    h.app.reply(task.id, 'split the plan into two phases');
    const regated = await h.drive(task.id);

    expect(regated.status).toBe('awaiting_gate');
    expect(runKinds(regated)).toEqual(['setup', 'persona', 'setup', 'persona']);
    const revision = h.runner.runs[1]?.request;
    expect(revision?.resumeSessionId).toBe(h.runner.runs[0]?.sessionId);
    expect(revision?.firstMessage).toContain('split the plan into two phases');
    expect(revision?.firstMessage).toContain('keep it short');
  });
});

describe('BaseRefresher on a branch with work', () => {
  it('keeps a branch with a commit and does not fetch', async () => {
    const h = harnessWithOrigin({ stages: [buildStage] });
    const task = h.newTask();
    const worktree = worktreeOf(h, task);
    fs.writeFileSync(path.join(worktree, 'work.txt'), 'work\n');
    gitIn(worktree, 'add', '.');
    gitIn(worktree, 'commit', '-q', '-m', 'work');
    const head = gitIn(worktree, 'rev-parse', 'HEAD');
    advanceOrigin(h);

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', baseRef: task.baseRef });
    expect(gitIn(worktree, 'rev-parse', 'HEAD')).toBe(head);
    expect(h.taskFile(task.id, 'driver.log')).toBeUndefined();
  });

  it.each([
    { state: 'modified', file: 'README.md', stage: false },
    { state: 'staged', file: 'README.md', stage: true },
    { state: 'untracked', file: 'new.txt', stage: false },
  ])('keeps a worktree with a $state file', async ({ file, stage }) => {
    const h = harnessWithOrigin({ stages: [buildStage] });
    const task = h.newTask();
    const worktree = worktreeOf(h, task);
    fs.writeFileSync(path.join(worktree, file), 'in progress\n');
    if (stage) gitIn(worktree, 'add', '.');
    const status = gitIn(worktree, 'status', '--porcelain');
    advanceOrigin(h);

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', baseRef: task.baseRef });
    expect(gitIn(worktree, 'rev-parse', 'HEAD')).toBe(task.baseRef);
    expect(gitIn(worktree, 'status', '--porcelain')).toBe(status);
    expect(fs.readFileSync(path.join(worktree, file), 'utf8')).toBe('in progress\n');
    expect(h.taskFile(task.id, 'driver.log')).toBeUndefined();
  });
});

describe('BaseRefresher when the branch cannot move', () => {
  it.each(['absent', 'unreachable'])('continues on the current base when origin is %s', async (origin) => {
    const h = harness({ stages: [buildStage] });
    if (origin === 'unreachable') h.repo.git('remote', 'add', 'origin', path.join(h.repo.root, 'no-such-repo'));
    const task = h.newTask();

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', baseRef: task.baseRef });
    expect(h.taskFile(task.id, 'driver.log')).toMatch(
      new RegExp(`^\\S+Z fetch of origin/main failed; T-001 continues on its current base ${task.baseRef}: .+\\n$`),
    );
  });

  it('keeps a base that origin does not contain', async () => {
    const h = harnessWithOrigin({ stages: [buildStage] });
    h.repo.writeFile('local.txt', 'not pushed\n');
    h.repo.commitAll('local only');
    const task = h.newTask();
    const newest = advanceOrigin(h);

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', baseRef: task.baseRef });
    expect(gitIn(worktreeOf(h, task), 'rev-parse', 'HEAD')).toBe(task.baseRef);
    expect(h.taskFile(task.id, 'driver.log')).toContain(
      `origin/main (${newest}) does not contain the base ${task.baseRef} of T-001`,
    );
  });

  it('continues on the current base when git refuses the move', async () => {
    const h = harnessWithOrigin({ stages: [buildStage] });
    const task = h.newTask();
    const worktree = worktreeOf(h, task);
    fs.writeFileSync(gitIn(worktree, 'rev-parse', '--path-format=absolute', '--git-path', 'index.lock'), '');
    advanceOrigin(h);

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', baseRef: task.baseRef });
    expect(gitIn(worktree, 'rev-parse', 'HEAD')).toBe(task.baseRef);
    expect(h.taskFile(task.id, 'driver.log')).toMatch(
      new RegExp(`^\\S+Z could not move ${task.branch} to origin/main; T-001 continues on its current base ${task.baseRef}: .+\\n$`),
    );
  });
});

describe('BaseRefresher around deploy and cleanup', () => {
  it('leaves a detached HEAD alone', async () => {
    const detach = { name: 'deploy', description: 'Detach HEAD', run: 'git checkout -q --detach', gate: 'human' as const };
    const h = harnessWithOrigin({ stages: [detach, buildStage, cleanupStage] });
    const task = h.newTask();
    await h.drive(task.id);
    advanceOrigin(h);

    h.app.approve(task.id);
    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', baseRef: task.baseRef });
    expect(h.taskFile(task.id, 'head.txt')).toBe(`${task.baseRef}\n`);
    expect(h.taskFile(task.id, 'driver.log')).toBeUndefined();
  });

  it('passes cleanup when the worktree is gone', async () => {
    const h = harnessWithOrigin({ stages: [cleanupStage] });
    const task = h.newTask();
    h.app.clean(task.id, { force: false });
    advanceOrigin(h);

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', baseRef: task.baseRef });
    expect(h.taskFile(task.id, 'driver.log')).toBeUndefined();
  });
});
