import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { taskView } from '../testing/fake-factory-app.js';
import { RunTimes } from '../testing/run-times.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

function tastingHarness(view: TaskView): TuiHarness {
  const h = TuiHarness.create([view], {
    config: new TastingWorkflow().config(),
    now: RunTimes.at(70),
    size: { columns: 120, rows: 40 },
  });

  onTestFinished(() => {
    h.dispose();
  });

  return h;
}

describe('a task at a stage with several personas', () => {
  it('names every working persona on the dashboard, in the header, in the chat and in the message input', async () => {
    const runs = ['salt', 'heat', 'sour'].map(persona => RunTimes.run({ stage: 'taste', persona, round: 1, from: 10 }));

    const h = tastingHarness(taskView('T-001', { status: 'running', stage: 'taste', runs }));
    await h.start();

    expect(h.frame()).toContain('salt, heat, sour working');

    await h.press(KEYS.enter, 'l');

    expect(h.frame()).toContain('... taste: salt, heat, sour working');
    expect(h.frame()).toMatch(/salt +\.\.\. thinking/);
    expect(h.frame()).toMatch(/heat +\.\.\. thinking/);
    expect(h.frame()).toMatch(/sour +\.\.\. thinking/);

    await h.press(KEYS.down);

    expect(h.frame()).toContain('type a message to salt, heat, sour');
  });

  it('lists the findings of each persona when the stage blocks the task', async () => {
    const runs = ['salt', 'heat', 'sour'].map(persona =>
      RunTimes.run({ stage: 'taste', persona, round: 1, from: 10, to: 20 })
    );

    const h = tastingHarness(taskView('T-001', { status: 'blocked', stage: 'taste', runs }));
    h.writeTaskFile('T-001', 'salt.md', '## Findings\n1. too salty\n');
    h.writeTaskFile('T-001', 'heat.md', '## Findings\n1. too hot\n');
    await h.start();

    expect(h.frame()).toContain('Findings in salt.md');
    expect(h.frame()).toContain('1. too salty');
    expect(h.frame()).toContain('Findings in heat.md');
    expect(h.frame()).toContain('1. too hot');
  });
});
