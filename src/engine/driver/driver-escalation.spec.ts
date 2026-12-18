import { describe, expect, it } from 'vitest';

import type { RunRecord, TaskState } from '../../tasks/task-state.js';

import { type TastingOptions, TastingWorkflow } from '../../testing/tasting-workflow.js';

const { cook, PLATE_FAILS_ONCE, serve, tasteRound } = TastingWorkflow;

const LOCAL = { runner: 'ollama', model: 'qwen3-coder:30b' } as const;
const FAILED_TASTE = { salt: { verdict: 'FAIL' } } as const;

const OPTIONS: TastingOptions = {
  chef: { ...LOCAL, lowEffort: { model: 'qwen3:8b' } },
  cook: { escalate: [{ after: 1, runner: 'claude', model: 'opus' }] },
};

function cooks(task: TaskState) {
  return task.runs
    .filter(run => run.stage === 'cook')
    .map(({ runner, model }: Pick<RunRecord, 'model' | 'runner'>) => ({ runner, model }));
}

function tastes(task: TaskState) {
  return task.runs
    .filter(run => run.stage === 'taste')
    .map(({ persona, runner, model }) => ({ persona, runner, model }));
}

describe('TaskDriver escalation', () => {
  it('moves a rejected stage to the escalated runner and model, ahead of lowEffort', async () => {
    const h = TastingWorkflow.harness(OPTIONS);
    h.runner.enqueue(cook(), ...tasteRound(FAILED_TASTE), cook(), ...tasteRound(), serve());

    const task = await h.drive(h.newTask().id);

    expect(task.status).toBe('done');
    expect(cooks(task)).toEqual([LOCAL, { runner: 'claude', model: 'opus' }]);
    expect(task.runs.filter(run => run.stage === 'cook').map(run => run.escalatedAfter)).toEqual([undefined, 1]);
  });

  it('runs a stage again on the escalated model when it does not write its file', async () => {
    const h = TastingWorkflow.harness({ ...OPTIONS, chef: { ...LOCAL, writes: ['dish.md'] } });
    h.runner.enqueue(cook(), cook({ files: { 'dish.md': 'soup' } }), ...tasteRound(), serve());

    const task = await h.drive(h.newTask().id);

    expect(task).toMatchObject({ status: 'done', cycles: 0 });
    expect(cooks(task)).toEqual([LOCAL, { runner: 'claude', model: 'opus' }]);
  });

  it('moves only the persona whose entry escalates when a later stage fails back to a stage with several', async () => {
    const h = TastingWorkflow.harness({
      personas: { salt: LOCAL, heat: LOCAL, sour: LOCAL },
      entries: { heat: { escalate: [{ after: 1, runner: 'claude', model: 'opus' }] } },
      plate: { run: PLATE_FAILS_ONCE, onFail: 'taste' },
    });

    h.runner.enqueue(cook(), ...tasteRound(), ...tasteRound(), serve());

    const task = await h.drive(h.newTask().id);

    expect(task).toMatchObject({ status: 'done', stageFailures: { taste: 1 } });

    expect(tastes(task)).toEqual([
      { persona: 'salt', ...LOCAL },
      { persona: 'heat', ...LOCAL },
      { persona: 'sour', ...LOCAL },
      { persona: 'salt', ...LOCAL },
      { persona: 'heat', runner: 'claude', model: 'opus' },
      { persona: 'sour', ...LOCAL },
    ]);
  });

  it('answers a message in the runner that owns the session, not the escalated one', async () => {
    const h = TastingWorkflow.harness(OPTIONS);
    const { id } = h.newTask();

    h.runner.enqueue(
      cook(),
      ...tasteRound({
        ...FAILED_TASTE,
        sour: {
          after: () => {
            h.append(id, { type: 'pause', at: h.at() });
          },
        },
      })
    );

    const paused = await h.drive(id);
    expect(paused.status).toBe('paused');

    h.store.save({ ...paused, stage: 'cook', stageFailures: { cook: 1 } });
    h.append(id, { type: 'message', text: 'less salt', at: h.at() });
    h.runner.enqueue(cook());
    const task = await h.drive(id);

    expect(cooks(task)).toEqual([LOCAL, LOCAL]);
  });
});
