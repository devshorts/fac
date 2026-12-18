import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskSize } from '../../../config/schema.js';
import type { TaskState } from '../../../tasks/task-state.js';
import type { ScriptedRun } from '../../../testing/fake-runner.js';

import { DriverHarness } from '../../../testing/driver-harness.js';
import { type TasteOptions, TastingWorkflow } from '../../../testing/tasting-workflow.js';

const APPROVING = 'Approving continues with the task as it is; reply to ask for a split or a smaller plan.';
const GATE = 'Approve or reply to continue past "sketch".';
const OVER = `${GATE} The planned size is 150 production lines; the cap is 100 production lines. ${APPROVING}`;
const MADE: ScriptedRun = { turns: [{ text: 'Made.' }] };

/** sketch (writes sketch.md; at most 100 lines unless rest.md has content) -> make. */
function harness(sketch: { sizes?: TaskSize[] } = {}): DriverHarness {
  const h = DriverHarness.create({
    workflow: {
      stages: [
        {
          name: 'sketch',
          description: 'Sketch the work',
          persona: 'sketcher',
          gate: 'if-needed',
          sizeCap: { file: 'sketch.md', maxLines: 100, splitFiles: ['rest.md'] },
          ...sketch,
        },
        { name: 'make', description: 'Make it', persona: 'maker' },
      ],
    },
    personas: [
      { name: 'sketcher', description: 'Sketches', prompt: 'You sketch.', writes: ['sketch.md'] },
      { name: 'maker', description: 'Makes', prompt: 'You make.' },
    ],
  });

  onTestFinished(() => h.dispose());

  return h;
}

function sketched(files: Record<string, string>, needsHuman: 'NO' | 'YES' = 'NO'): ScriptedRun {
  return { turns: [{ text: `Sketched.\nNEEDS_HUMAN: ${needsHuman}`, files }] };
}

function ofLines(lines: number): Record<string, string> {
  return { 'sketch.md': `# Sketch\n\nPLANNED_LINES: ${lines}\n` };
}

/** Drives a new task whose sketcher ends with `run`; the maker is ready in case the task goes on. */
function driveSketch(h: DriverHarness, run: ScriptedRun): Promise<TaskState> {
  const task = h.newTask();
  h.runner.enqueue(run, MADE);

  return h.drive(task.id);
}

function stagesRun(task: TaskState): string[] {
  return task.runs.map(run => run.stage);
}

describe('a persona stage with a sizeCap', () => {
  it('stops an oversized plan, although the persona reported NO', async () => {
    const waiting = await driveSketch(harness(), sketched(ofLines(150)));

    expect(waiting).toMatchObject({ status: 'awaiting_gate', stage: 'sketch', note: OVER });
    expect(waiting.runs[0]?.needsHuman).toBe(false);
    expect(waiting.gateHeldByFac).toBe(true);
  });

  it('drops the gate marker once the task goes on', async () => {
    const h = harness();
    const waiting = await driveSketch(h, sketched(ofLines(150)));

    h.app.approve(waiting.id, 'cli');
    const done = await h.drive(waiting.id);

    expect(done.gateHeldByFac).toBeUndefined();
  });

  it('stops a plan without a size', async () => {
    const waiting = await driveSketch(harness(), sketched({ 'sketch.md': '# Sketch\n' }));

    expect(waiting).toMatchObject({ status: 'awaiting_gate', stage: 'sketch' });
    expect(waiting.note).toContain('sketch.md has no readable PLANNED_LINES line');
  });

  it('continues at the cap', async () => {
    const done = await driveSketch(harness(), sketched(ofLines(100)));

    expect(done.status).toBe('done');
    expect(done.note).toBeUndefined();
  });

  it('continues with a split', async () => {
    const done = await driveSketch(harness(), sketched({ ...ofLines(150), 'rest.md': '# The rest\n' }));

    expect(done.status).toBe('done');
  });

  it('stops when the split file is blank', async () => {
    const waiting = await driveSketch(harness(), sketched({ ...ofLines(150), 'rest.md': '\n' }));

    expect(waiting).toMatchObject({ status: 'awaiting_gate', note: OVER });
  });

  it('continues with the oversized plan once a person approves it', async () => {
    const h = harness();
    const waiting = await driveSketch(h, sketched(ofLines(150)));

    h.app.approve(waiting.id, 'cli');
    const done = await h.drive(waiting.id);

    expect(done.status).toBe('done');
    expect(stagesRun(done)).toEqual(['sketch', 'make']);
  });

  it('checks the plan again after a reply', async () => {
    const h = harness();
    const task = h.newTask();
    h.runner.enqueue(sketched(ofLines(150)), sketched(ofLines(120)), sketched(ofLines(80)), MADE);
    await h.drive(task.id);

    h.app.reply(task.id, 'Make it smaller.', 'cli');
    const stillOver = await h.drive(task.id);

    h.app.reply(task.id, 'Smaller still.', 'cli');
    const done = await h.drive(task.id);

    expect(stillOver.status).toBe('awaiting_gate');
    expect(stillOver.note).toContain('The planned size is 120 production lines');
    expect(done.status).toBe('done');
    expect(stagesRun(done)).toEqual(['sketch', 'sketch', 'sketch', 'make']);
  });

  it("puts the size before the note of the persona's own gate", async () => {
    const waiting = await driveSketch(harness(), sketched(ofLines(150), 'YES'));

    expect(waiting.status).toBe('awaiting_gate');
    expect(waiting.note?.startsWith(`${OVER} Gate questions are only in markdown`)).toBe(true);
  });

  it('does not check a skipped stage', async () => {
    const h = harness({ sizes: ['large'] });
    const task = h.newTask('Fix typo', 'small');
    h.runner.enqueue(MADE);

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.runs.map(run => run.kind)).toEqual(['skipped', 'persona']);
  });

  it('tells the persona the format and the cap', async () => {
    const h = harness();

    await driveSketch(h, sketched(ofLines(100)));

    const [sketcher, maker] = h.runner.runs.map(run => run.request.firstMessage);
    expect(sketcher).toContain('PLANNED_LINES: <n>');
    expect(sketcher).toContain('100 production lines');
    expect(maker).not.toContain('PLANNED_LINES');
  });
});

describe('a stage with several personas and a sizeCap', () => {
  it('checks the size once, after every persona passed', async () => {
    const noHuman: TasteOptions = { signals: ['NEEDS_HUMAN: NO'] };

    const h = TastingWorkflow.harness({
      taste: { gate: 'if-needed', sizeCap: { file: 'salt.md', maxLines: 100 } },
    });

    const waiting = await TastingWorkflow.waitingTask(h, {
      salt: { ...noHuman, notes: 'PLANNED_LINES: 150' },
      heat: noHuman,
      sour: noHuman,
    });

    expect(waiting).toMatchObject({
      stage: 'taste',
      note:
        'Approve or reply to continue past "taste". ' +
        `The planned size is 150 production lines; the cap is 100 production lines. ${APPROVING}`,
    });
  });
});
