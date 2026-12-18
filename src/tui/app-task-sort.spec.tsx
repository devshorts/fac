import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

function titled(id: string, title: string, options: TaskViewOptions): TaskView {
  const view = taskView(id, options);

  return { ...view, task: { ...view.task, title } };
}

/** Running T-001, paused T-002 and T-006, then queued T-003, T-004 and T-005 in that order. */
function views(): TaskView[] {
  return [
    titled('T-001', 'Zoom sessions', { status: 'running' }),
    titled('T-002', 'Beta labels', { status: 'paused' }),
    titled('T-003', 'Import sessions', { status: 'ready', queueRank: 'a0' }),
    titled('T-004', 'Retry uploads', { status: 'ready', queueRank: 'a1' }),
    titled('T-005', 'Archive sessions', { status: 'ready', queueRank: 'a2' }),
    titled('T-006', 'Alpha sessions', { status: 'paused' }),
  ];
}

async function started(): Promise<TuiHarness> {
  const h = TuiHarness.create(views());

  onTestFinished(() => {
    h.dispose();
  });

  await h.start();

  return h;
}

/** Task ids in the order the list shows them. */
function listed(h: TuiHarness): string[] {
  return [...h.frame().matchAll(/^│ [ !\d]{3}(T-\d{3}) /gm)].map(match => match[1] ?? '');
}

const QUEUE = ['T-003', 'T-004', 'T-005'];

describe('TUI task sort', () => {
  it('cycles id, status and title and shows the active sort in the list title', async () => {
    const h = await started();
    expect(listed(h)).toEqual(['T-001', 'T-002', 'T-006', ...QUEUE]);

    await h.press('O');
    expect(h.frame()).toContain('Tasks by id');
    expect(listed(h)).toEqual(['T-001', 'T-002', 'T-006', ...QUEUE]);

    await h.press('O');
    expect(h.frame()).toContain('Tasks by status');
    expect(listed(h)).toEqual(['T-001', 'T-002', 'T-006', ...QUEUE]);

    await h.press('O');
    expect(h.frame()).toContain('Tasks by title');
    expect(listed(h)).toEqual(['T-006', 'T-002', 'T-001', ...QUEUE]);

    await h.press('O');
    expect(h.frame()).not.toContain('Tasks by');
    expect(listed(h)).toEqual(['T-001', 'T-002', 'T-006', ...QUEUE]);
  });

  it('orders search matches by the chosen sort', async () => {
    const h = await started();

    await h.press('O', 'O', 'O', '/', 's', 'e', 's', 's', KEYS.enter);

    expect(listed(h)).toEqual(['T-006', 'T-001', 'T-003', 'T-005']);
  });

  it('keeps the graph in dependency order and says the sort applies to the flat list', async () => {
    const h = await started();

    await h.press('v', 'O');

    expect(h.frame()).toContain('Tasks (graph)');
    expect(h.statusRow()).toContain('The graph keeps its dependency order; the sort applies to the flat list.');
  });
});
