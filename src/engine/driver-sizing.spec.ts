import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

import type { TaskSize } from '../config/schema.js';
import type { TaskState } from '../tasks/task-state.js';
import type { ScriptedRun } from '../testing/fake-runner.js';
import type { WorkflowInput } from '../testing/temp-repo.js';

import { stringMatching } from '../testing/asymmetric-matchers.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { SizedWorkflow } from '../testing/sized-workflow.js';

const harnesses: DriverHarness[] = [];

function harness(workflow: WorkflowInput = SizedWorkflow.input()): DriverHarness {
  const created = DriverHarness.create({ workflow, personas: SizedWorkflow.personas() });
  harnesses.push(created);

  return created;
}

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

/** A task whose branch has a commit, so the driver does not look for a newer base before each stage. */
function startedTask(h: DriverHarness, title?: string, size?: TaskSize): TaskState {
  const task = h.newTask(title, size);
  h.commitInWorktree(task, { files: { 'work.txt': 'task change\n' }, message: 'task change' });

  return task;
}

function executed(task: TaskState): string[] {
  return task.runs.filter(run => run.kind !== 'skipped').map(run => run.stage);
}

function skipped(task: TaskState): string[] {
  return task.runs.filter(run => run.kind === 'skipped').map(run => run.stage);
}

function failingStructure(n: number): ScriptedRun {
  return {
    turns: [{ text: 'Duplicates.\nVERDICT: FAIL', files: { 'structure.md': `finding ${n}: duplicates parseLimit` } }],
  };
}

describe('TaskDriver sizes', { timeout: 60_000 }, () => {
  it("takes the size from intake's SIZE line and skips to build", async () => {
    const h = harness();
    const task = startedTask(h);

    h.runner.enqueue(
      ...SizedWorkflow.runs({ intake: 'Brief.\nSIZE: SMALL', stages: ['intake', 'build', 'review', 'ci'] })
    );

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.size).toEqual({ value: 'small', source: 'signal' });

    expect(done.runs.slice(0, 7).map(run => [run.stage, run.kind])).toEqual([
      ['intake', 'persona'],
      ['plan', 'skipped'],
      ['plan-review', 'skipped'],
      ['synthesize', 'skipped'],
      ['design', 'skipped'],
      ['build', 'persona'],
      ['structure', 'skipped'],
    ]);

    expect(done.runs[0]?.size).toBe('small');
    expect(h.runner.runs).toHaveLength(4);
  });

  it('records skipped runs without processes or logs', async () => {
    const h = harness();
    const task = startedTask(h, 'Fix typo', 'small');
    h.runner.enqueue(...SizedWorkflow.runs({ stages: ['intake', 'build', 'review', 'ci'] }));

    const done = await h.drive(task.id);

    const skips = done.runs.filter(run => run.kind === 'skipped');
    expect(skips.map(run => run.stage)).toEqual(['plan', 'plan-review', 'synthesize', 'design', 'structure']);

    for (const run of skips) {
      expect(run.skipReason).toMatch(/^size small is not in \[/);
      expect(run.endedAt).toBeDefined();
      expect(run.logPath).toBeUndefined();
      expect(fs.existsSync(h.repo.paths.runLogFile(task.id, run.runId))).toBe(false);
    }
    const promptedStages = h.runner.runs.map(run => /- Stage: (\S+)/.exec(run.request.firstMessage)?.[1]);
    expect(promptedStages).toEqual(['intake', 'build', 'review', 'ci']);
  });

  it('a later SIZE in the same run replaces the earlier one', async () => {
    const h = harness();
    const task = startedTask(h);

    const shrink = {
      turns: [
        {
          text: 'SIZE: LARGE',
          during: () => {
            h.append(task.id, { type: 'message', text: 'shrink scope', at: h.at() });
          },
        },
        { text: 'Smaller now.\nSIZE: MEDIUM' },
      ],
    };

    h.runner.enqueue(shrink, ...SizedWorkflow.runs({ stages: ['plan', 'build', 'review', 'ci'] }));

    const done = await h.drive(task.id);

    expect(done.size).toEqual({ value: 'medium', source: 'signal' });
    expect(skipped(done)).toContain('plan-review');
  });

  it("a given size ignores intake's SIZE", async () => {
    const h = harness();
    const task = startedTask(h, 'Fix typo', 'small');
    h.runner.enqueue(...SizedWorkflow.runs({ intake: 'SIZE: LARGE', stages: ['intake', 'build', 'review', 'ci'] }));

    const done = await h.drive(task.id);

    expect(done.size).toEqual({ value: 'small', source: 'given' });
    expect(skipped(done)).toContain('plan');
    expect(done.runs[0]).toMatchObject({ stage: 'intake', size: 'large' });
  });

  it('a skipped human or if-needed stage does not stop at its gate', async () => {
    const h = harness({
      stages: [
        { name: 'intake', description: 'Intake', persona: 'intake' },
        { name: 'approve', description: 'Approve', persona: 'planner', gate: 'human', sizes: ['large'] },
        { name: 'ask', description: 'Ask', persona: 'designer', gate: 'if-needed', sizes: ['large'] },
        { name: 'build', description: 'Build', persona: 'builder' },
      ],
    });

    const task = startedTask(h, 'Fix typo', 'small');
    h.runner.enqueue(...SizedWorkflow.runs({ stages: ['intake', 'build'] }));

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(skipped(done)).toEqual(['approve', 'ask']);
  });

  it('a reply at the gate runs the stage again although its persona made the task too small for it', async () => {
    const h = harness({
      stages: [
        { name: 'plan', description: 'Plan', persona: 'planner', gate: 'human', sizes: ['medium', 'large'] },
        { name: 'build', description: 'Build', persona: 'builder' },
      ],
    });

    const task = startedTask(h);
    h.runner.enqueue({ turns: [{ text: 'A short plan.\nSIZE: SMALL' }] });
    const waiting = await h.drive(task.id);

    h.app.reply(task.id, 'Cover the error case.', 'cli');
    h.runner.enqueue({ turns: [{ text: 'Covered.' }] });
    const again = await h.drive(task.id);

    expect(waiting).toMatchObject({ status: 'awaiting_gate', size: { value: 'small', source: 'signal' } });
    expect(again).toMatchObject({ status: 'awaiting_gate', stage: 'plan' });
    expect(executed(again)).toEqual(['plan', 'plan']);
    expect(skipped(again)).toEqual([]);

    const replied = h.runner.runs[1]?.request;
    expect(replied?.resumeSessionId).toBe(waiting.runs[0]?.sessionId);
    expect(replied?.firstMessage).toContain('Cover the error case.');
  });

  it('medium runs intake, plan, build, structure, review, pr, ci, merge, deploy, cleanup', async () => {
    const h = harness();
    const task = startedTask(h, 'Add flag', 'medium');
    h.runner.enqueue(...SizedWorkflow.runs({ stages: ['intake', 'plan', 'build', 'structure', 'review', 'ci'] }));

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');

    expect(executed(done)).toEqual([
      'intake',
      'plan',
      'build',
      'structure',
      'review',
      'pr',
      'ci',
      'merge',
      'deploy',
      'cleanup',
    ]);
  });

  it('a small task skips structure and goes from build to review', async () => {
    const h = harness();
    const task = startedTask(h, 'Fix typo', 'small');
    h.runner.enqueue(...SizedWorkflow.runs({ stages: ['intake', 'build', 'review', 'ci'] }));

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');

    expect(done.runs.find(run => run.stage === 'structure')).toMatchObject({
      kind: 'skipped',
      skipReason: stringMatching(/^size small/),
    });

    expect(executed(done).slice(1, 3)).toEqual(['build', 'review']);
    expect(h.runner.runs.some(run => run.request.firstMessage.includes('- Stage: structure'))).toBe(false);
  });

  it('a structure FAIL loops a medium task back to build with the findings, then passes on to review', async () => {
    const h = harness();
    const task = startedTask(h, 'Add flag', 'medium');

    h.runner.enqueue(
      ...SizedWorkflow.runs({ stages: ['intake', 'plan', 'build'] }),
      failingStructure(1),
      ...SizedWorkflow.runs({ stages: ['build', 'structure', 'review', 'ci'] })
    );

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', loops: { structure: 1 } });
    expect(h.runner.runs[4]?.request.firstMessage).toContain('finding 1: duplicates parseLimit');

    expect(executed(done)).toEqual([
      'intake',
      'plan',
      'build',
      'structure',
      'build',
      'structure',
      'review',
      'pr',
      'ci',
      'merge',
      'deploy',
      'cleanup',
    ]);
  });

  it('blocks after a second structure FAIL', async () => {
    const h = harness();
    const task = startedTask(h, 'Add flag', 'medium');

    h.runner.enqueue(
      ...SizedWorkflow.runs({ stages: ['intake', 'plan', 'build'] }),
      failingStructure(1),
      ...SizedWorkflow.runs({ stages: ['build'] }),
      failingStructure(2)
    );

    const blocked = await h.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'structure', loops: { structure: 2 } });
    expect(blocked.note).toContain('structure-reviewer verdict FAIL');
    expect(h.runner.remaining).toBe(0);
  });

  it('large runs all 13 stages', async () => {
    const h = harness();
    const task = startedTask(h, 'New subsystem', 'large');

    h.runner.enqueue(
      ...SizedWorkflow.runs({
        planReview: 'Two findings.\nFINDINGS: YES',
        stages: ['intake', 'plan', 'plan-review', 'synthesize', 'design', 'build', 'structure', 'review', 'ci'],
      })
    );

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(executed(done)).toEqual([...SizedWorkflow.STAGES]);
    expect(skipped(done)).toEqual([]);
  });

  it('FINDINGS: NO skips synthesize', async () => {
    const h = harness();
    const task = startedTask(h, 'New subsystem', 'large');

    h.runner.enqueue(
      ...SizedWorkflow.runs({
        planReview: 'Sound plan.\nFINDINGS: NO',
        stages: ['intake', 'plan', 'plan-review', 'design', 'build', 'structure', 'review', 'ci'],
      })
    );

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.runs.find(run => run.stage === 'plan-review')?.flags).toEqual({ FINDINGS: false });

    expect(done.runs.find(run => run.stage === 'synthesize')).toMatchObject({
      kind: 'skipped',
      skipReason: '"plan-review" reported FINDINGS: NO',
    });
  });

  it('an unsized task runs every stage', async () => {
    const h = harness();
    const task = startedTask(h);

    h.runner.enqueue(
      ...SizedWorkflow.runs({
        stages: ['intake', 'plan', 'plan-review', 'synthesize', 'design', 'build', 'structure', 'review', 'ci'],
      })
    );

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.size).toBeUndefined();
    expect(executed(done)).toEqual([...SizedWorkflow.STAGES]);
  });
});

describe('TaskDriver skipWhen sizeSet', () => {
  const INTAKE_THEN_REVIEW: WorkflowInput = {
    stages: [
      { name: 'intake', description: 'Intake', persona: 'intake', skipWhen: 'sizeSet' },
      { name: 'review', description: 'Review', persona: 'reviewer', onFail: 'intake' },
    ],
  };

  it('skips the stage for a given size', async () => {
    const h = harness(INTAKE_THEN_REVIEW);
    const task = startedTask(h, 'Fix typo', 'small');
    h.runner.enqueue(...SizedWorkflow.runs({ stages: ['review'] }));

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');

    expect(done.runs[0]).toMatchObject({
      stage: 'intake',
      kind: 'skipped',
      skipReason: 'skipWhen sizeSet: size small was set by --size',
    });

    expect(h.runner.runs).toHaveLength(1);
  });

  it('runs it for an unsized task, also when it loops back after a SIZE signal', async () => {
    const h = harness(INTAKE_THEN_REVIEW);
    const task = startedTask(h);

    h.runner.enqueue(
      ...SizedWorkflow.runs({ intake: 'SIZE: SMALL', stages: ['intake'] }),
      { turns: [{ text: 'Unclear.\nVERDICT: FAIL' }] },
      ...SizedWorkflow.runs({ stages: ['intake', 'review'] })
    );

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done', size: { value: 'small', source: 'signal' } });
    expect(executed(done)).toEqual(['intake', 'review', 'intake', 'review']);
    expect(skipped(done)).toEqual([]);
  });
});
