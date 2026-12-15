import fs from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { SizedWorkflow } from '../testing/sized-workflow.js';
import type { WorkflowInput } from '../testing/temp-repo.js';

const harnesses: DriverHarness[] = [];

function harness(workflow: WorkflowInput = SizedWorkflow.input()): DriverHarness {
  const created = DriverHarness.create({ workflow, personas: SizedWorkflow.personas() });
  harnesses.push(created);
  return created;
}

afterEach(() => {
  harnesses.splice(0).forEach((created) => created.dispose());
});

function executed(task: TaskState): string[] {
  return task.runs.filter((run) => run.kind !== 'skipped').map((run) => run.stage);
}

function skipped(task: TaskState): string[] {
  return task.runs.filter((run) => run.kind === 'skipped').map((run) => run.stage);
}

describe('TaskDriver sizes', () => {
  it("takes the size from intake's SIZE line and skips to build", async () => {
    const h = harness();
    const task = h.newTask();
    h.runner.enqueue(...SizedWorkflow.runs({ intake: 'Brief.\nSIZE: SMALL', stages: ['intake', 'build', 'review', 'ci'] }));

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.size).toEqual({ value: 'small', source: 'signal' });
    expect(done.runs.slice(0, 6).map((run) => [run.stage, run.kind])).toEqual([
      ['intake', 'persona'],
      ['plan', 'skipped'],
      ['plan-review', 'skipped'],
      ['synthesize', 'skipped'],
      ['design', 'skipped'],
      ['build', 'persona'],
    ]);
    expect(done.runs[0]?.size).toBe('small');
    expect(h.runner.runs).toHaveLength(4);
  });

  it('records skipped runs without processes or logs', async () => {
    const h = harness();
    const task = h.newTask('Fix typo', 'small');
    h.runner.enqueue(...SizedWorkflow.runs({ stages: ['intake', 'build', 'review', 'ci'] }));

    const done = await h.drive(task.id);

    const skips = done.runs.filter((run) => run.kind === 'skipped');
    expect(skips.map((run) => run.stage)).toEqual(['plan', 'plan-review', 'synthesize', 'design']);
    for (const run of skips) {
      expect(run.skipReason).toMatch(/^size small is not in \[/);
      expect(run.endedAt).toBeDefined();
      expect(run.logPath).toBeUndefined();
      expect(fs.existsSync(h.repo.paths.runLogFile(task.id, run.runId))).toBe(false);
    }
    const promptedStages = h.runner.runs.map((run) => /- Stage: (\S+)/.exec(run.request.firstMessage)?.[1]);
    expect(promptedStages).toEqual(['intake', 'build', 'review', 'ci']);
  });

  it('a later SIZE in the same run replaces the earlier one', async () => {
    const h = harness();
    const task = h.newTask();
    const shrink = {
      turns: [
        { text: 'SIZE: LARGE', during: () => h.append(task.id, { type: 'message', text: 'shrink scope', at: h.at() }) },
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
    const task = h.newTask('Fix typo', 'small');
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
    const task = h.newTask('Fix typo', 'small');
    h.runner.enqueue(...SizedWorkflow.runs({ stages: ['intake', 'build'] }));

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(skipped(done)).toEqual(['approve', 'ask']);
  });

  it('medium runs intake, plan, build, review, pr, ci, merge, deploy, cleanup', async () => {
    const h = harness();
    const task = h.newTask('Add flag', 'medium');
    h.runner.enqueue(...SizedWorkflow.runs({ stages: ['intake', 'plan', 'build', 'review', 'ci'] }));

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(executed(done)).toEqual(['intake', 'plan', 'build', 'review', 'pr', 'ci', 'merge', 'deploy', 'cleanup']);
  });

  it('large runs all 12 stages', async () => {
    const h = harness();
    const task = h.newTask('New subsystem', 'large');
    h.runner.enqueue(
      ...SizedWorkflow.runs({
        planReview: 'Two findings.\nFINDINGS: YES',
        stages: ['intake', 'plan', 'plan-review', 'synthesize', 'design', 'build', 'review', 'ci'],
      }),
    );

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(executed(done)).toEqual([...SizedWorkflow.STAGES]);
    expect(skipped(done)).toEqual([]);
  });

  it('FINDINGS: NO skips synthesize', async () => {
    const h = harness();
    const task = h.newTask('New subsystem', 'large');
    h.runner.enqueue(
      ...SizedWorkflow.runs({
        planReview: 'Sound plan.\nFINDINGS: NO',
        stages: ['intake', 'plan', 'plan-review', 'design', 'build', 'review', 'ci'],
      }),
    );

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.runs.find((run) => run.stage === 'plan-review')?.flags).toEqual({ FINDINGS: false });
    expect(done.runs.find((run) => run.stage === 'synthesize')).toMatchObject({
      kind: 'skipped',
      skipReason: '"plan-review" reported FINDINGS: NO',
    });
  });

  it('an unsized task runs every stage', async () => {
    const h = harness();
    const task = h.newTask();
    h.runner.enqueue(
      ...SizedWorkflow.runs({ stages: ['intake', 'plan', 'plan-review', 'synthesize', 'design', 'build', 'review', 'ci'] }),
    );

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.size).toBeUndefined();
    expect(executed(done)).toEqual([...SizedWorkflow.STAGES]);
  });
});
