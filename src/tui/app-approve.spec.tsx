import { afterEach, describe, expect, it } from 'vitest';

import type { FactoryConfig } from '../config/schema.js';
import type { TaskView } from '../engine/engine-contracts.js';

import { WorkflowSchema } from '../config/schema.js';
import { taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const harnesses: TuiHarness[] = [];

async function started(views: TaskView[], files: Record<string, string> = {}): Promise<TuiHarness> {
  const h = TuiHarness.create(views);
  harnesses.push(h);

  Object.entries(files).forEach(([name, content]) => {
    h.writeTaskFile('T-001', name, content);
  });

  await h.start();

  return h;
}

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

const AT_DESIGN = [taskView('T-001', { status: 'awaiting_gate', stage: 'design' })];
const DESIGN_FILES = { 'brief.md': 'brief', 'design.md': 'DESIGN BODY' };
const PROMPT = 'Approve design for T-001? y/n';

/** The usual test workflow with a design stage that may propose a split. */
function splittingConfig(): FactoryConfig {
  const config = tuiTestConfig();

  const stages = config.workflow.stages.map(stage =>
    stage.name === 'design' ? { ...stage, proposesSplit: true } : stage
  );

  return { ...config, workflow: WorkflowSchema.parse({ ...config.workflow, stages }) };
}

function rowOf(frame: string, id: string): string {
  return frame.split('\n').find(line => line.includes(id)) ?? '';
}

describe('approving a gate', () => {
  it('enter opens the task view and approves nothing', async () => {
    const h = await started(AT_DESIGN, DESIGN_FILES);

    await h.press(KEYS.enter);

    expect(h.app.approve).not.toHaveBeenCalled();
    expect(h.frame()).not.toContain(PROMPT);
    expect(h.activeTab()).toBe('Overview');
  });

  it('a in the list asks first and shows the gate file', async () => {
    const h = await started(AT_DESIGN, DESIGN_FILES);

    await h.press('a');

    expect(h.app.approve).not.toHaveBeenCalled();
    expect(h.frame()).toContain(PROMPT);
    expect(h.activeTab()).toBe('Context (2)');
    expect(h.frame()).toContain('DESIGN BODY');
  });

  it('shows Overview when the gate has no key file', async () => {
    const h = await started(AT_DESIGN, { 'brief.md': 'brief' });

    await h.press('a');

    expect(h.frame()).toContain(PROMPT);
    expect(h.activeTab()).toBe('Overview');
  });

  it('y approves exactly once and returns to the list', async () => {
    const h = await started(AT_DESIGN, DESIGN_FILES);

    await h.press('a', 'y');

    expect(h.app.approve).toHaveBeenCalledTimes(1);
    expect(h.app.approve).toHaveBeenCalledWith('T-001', 'tui');
    expect(h.frame()).toContain('Approved design for T-001.');
    expect(h.frame()).not.toContain('? y/n');
    expect(h.frame()).toContain('enter open');
  });

  it.each([
    ['n', 'n'],
    ['esc', KEYS.esc],
  ])('%s cancels', async (_name, key) => {
    const h = await started(AT_DESIGN, DESIGN_FILES);

    await h.press('a', key);

    expect(h.app.approve).not.toHaveBeenCalled();
    expect(h.frame()).not.toContain(PROMPT);
    expect(h.frame()).toContain('Approval cancelled.');
  });

  it('ignores enter and other keys while the prompt is open', async () => {
    const h = await started(AT_DESIGN, DESIGN_FILES);

    await h.press('a', KEYS.enter, KEYS.enter, 'q', 'x', '?');

    expect(h.app.approve).not.toHaveBeenCalled();
    expect(h.app.clean).not.toHaveBeenCalled();
    expect(h.frame()).toContain(PROMPT);
    expect(h.frame()).toContain('y confirm  n/esc cancel');
  });

  it('a in the task view asks first and stays in the view after y', async () => {
    const h = await started(AT_DESIGN, DESIGN_FILES);
    await h.press(KEYS.enter, 'l');

    await h.press('a');
    expect(h.frame()).toContain(PROMPT);
    expect(h.activeTab()).toBe('Context (2)');
    expect(h.frame()).toContain('DESIGN BODY');

    await h.press('y');
    expect(h.app.approve).toHaveBeenCalledWith('T-001', 'tui');
    expect(h.activeTab()).toBe('Context (2)');
  });

  it.each([
    ['a', 'a'],
    ['a in the view', KEYS.enter],
  ])('%s on a task with no gate shows a message', async (_name, first) => {
    const h = await started([taskView('T-001', { status: 'running' })]);

    await h.press(first, 'a');

    expect(h.frame()).not.toContain('? y/n');
    expect(h.app.approve).not.toHaveBeenCalled();
    expect(h.frame()).toContain('T-001 has no gate to approve (running).');
  });
});

describe('accepting a proposed split', () => {
  it('asks first, then creates the tasks and returns to the list', async () => {
    const h = TuiHarness.create(AT_DESIGN, { config: splittingConfig() });
    harnesses.push(h);
    await h.start();

    await h.press('S');
    expect(h.frame()).toContain('Create the tasks design proposes in place of T-001? y/n');
    expect(h.app.split).not.toHaveBeenCalled();

    await h.press('y');
    expect(h.app.split).toHaveBeenCalledExactlyOnceWith('T-001', 'tui');
    expect(h.app.approve).not.toHaveBeenCalled();
    expect(h.frame()).toContain('Split T-001 into T-002, T-003.');
  });
});

describe('waiting on you', () => {
  it('says in each row and in the detail pane what a task waits for', async () => {
    const h = await started([
      taskView('T-001', { status: 'awaiting_gate', stage: 'synthesize' }),
      taskView('T-002', { status: 'blocked' }),
      taskView('T-003', { status: 'running' }),
      taskView('T-004', { status: 'running', stale: true }),
    ]);

    const frame = h.frame();

    expect(rowOf(frame, 'T-001')).toMatch(/synthesize\s+answer questions\s+Task T-001/);
    expect(rowOf(frame, 'T-002')).toMatch(/plan\s+blocked\s+Task T-002/);
    expect(rowOf(frame, 'T-004')).toContain('stale driver');
    expect(rowOf(frame, 'T-003')).toMatch(/running\s+plan\s+Task T-003/);
    expect(frame).toContain('Waiting at the synthesize gate');

    await h.press('j');
    expect(h.frame()).toContain('Blocked at plan');
  });

  it('puts what the gate waits for in the header note', async () => {
    const h = await started(AT_DESIGN, DESIGN_FILES);

    await h.press(KEYS.enter);

    expect(h.frame()).toContain('design: review design');
    expect(h.frame()).not.toContain('Waiting on you:');
  });
});
