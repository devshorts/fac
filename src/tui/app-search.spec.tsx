import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { customKeys } from '../testing/key-overrides.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';

function titled(id: string, title: string, options: TaskViewOptions): TaskView {
  const view = taskView(id, options);

  return { ...view, task: { ...view.task, title } };
}

/** Running T-001, paused T-002, then queued T-003, T-004 and T-005 in that order. */
function views(): TaskView[] {
  return [
    titled('T-001', 'Export sessions', { status: 'running' }),
    titled('T-002', 'Quick axis labels', { status: 'paused' }),
    titled('T-003', 'Import sessions', { status: 'ready', queueRank: 'a0' }),
    titled('T-004', 'Retry uploads', { status: 'ready', queueRank: 'a1' }),
    titled('T-005', 'Archive sessions', { status: 'ready', queueRank: 'a2' }),
  ];
}

async function started(options: TuiHarnessOptions = {}, tasks = views()): Promise<TuiHarness> {
  const h = TuiHarness.create(tasks, options);

  onTestFinished(() => {
    h.dispose();
  });

  await h.start();

  return h;
}

/** Opens the search, types `text` one key at a time and leaves the input open. */
async function search(h: TuiHarness, text: string): Promise<void> {
  await h.press('/', ...text.split(''));
}

async function keepSearch(h: TuiHarness, text: string): Promise<void> {
  await search(h, text);
  await h.press(KEYS.enter);
}

/** Task ids in the order the list shows them. */
function listed(h: TuiHarness): string[] {
  return [...h.frame().matchAll(/^│ [ !\d]{3}(T-\d{3}) /gm)].map(match => match[1] ?? '');
}

const ALL = ['T-001', 'T-002', 'T-003', 'T-004', 'T-005'];
const SESSIONS = ['T-001', 'T-003', 'T-005'];
const BACKSPACE = '\u007F';

describe('TUI task search: typing', () => {
  it('opens an input that starts with / and takes the task keys as text', async () => {
    const h = await started();

    await search(h, 'qax');

    expect(h.statusRow()).toMatch(/^\/ qax/);
    expect(h.statusRow()).toContain('(enter to keep, esc to clear)');
    expect(h.app.cancel).not.toHaveBeenCalled();
    expect(h.app.previewCancel).not.toHaveBeenCalled();
    expect(h.app.approve).not.toHaveBeenCalled();
  });

  it('narrows after each character and widens after each backspace', async () => {
    const h = await started();

    await search(h, 'i');
    expect(listed(h)).toEqual(ALL.filter(id => id !== 'T-004'));

    await h.press('m');
    expect(listed(h)).toEqual(['T-003']);

    await h.press(BACKSPACE);
    expect(listed(h)).toEqual(ALL.filter(id => id !== 'T-004'));

    await h.press(BACKSPACE);
    expect(listed(h)).toEqual(ALL);
  });

  it('keeps every character of keys that arrive before the next render', async () => {
    const h = await started();

    await h.press('/');
    await h.pressRapidly('r', 'e', 't', 'r', 'y', KEYS.enter);

    expect(listed(h)).toEqual(['T-004']);
    expect(h.frame()).toContain('Tasks matching "retry"');
  });

  it('keeps real queue numbers and shows no heading of a group without a match', async () => {
    const h = await started();

    await search(h, 'archive');
    expect(h.frame()).toMatch(/^│ {2}3 T-005 /m);
    expect(h.frame()).toContain('Queue');

    await h.press(KEYS.esc);
    await search(h, 'export');
    expect(h.frame()).not.toContain('Queue');
  });

  it('names the text when nothing matches', async () => {
    const h = await started();

    await search(h, 'zebra');

    expect(listed(h)).toEqual([]);
    expect(h.frame()).toContain('No task matches "zebra".');
    expect(h.frame()).not.toContain('No tasks.');
  });

  it('stays one row at 80 columns when the text is longer than the row', async () => {
    const h = await started({ size: { columns: 80, rows: 24 } });
    const rows = h.frame().split('\n').length;

    await h.press('/');
    await h.type(`${'long '.repeat(30)}end`);

    expect(h.frame().split('\n')).toHaveLength(rows);
    expect(h.statusRow()).toMatch(/^\/ .*end.*esc to clear\)$/);
    expect(h.statusRow().length).toBeLessThanOrEqual(80);
    expect(h.footerRow()).toContain('enter open');
  });

  it('ignores the mouse while the input is open and selects filtered rows after enter', async () => {
    const h = await started();

    await search(h, 'sessions');
    const point = h.cellOf('T-005');
    await h.click(point);
    expect(h.selectedTaskId()).toBe('T-001');

    await h.press(KEYS.enter);
    await h.click(point);
    expect(h.selectedTaskId()).toBe('T-005');
  });
});

describe('TUI task search: keeping and clearing', () => {
  it('enter keeps the filter and gives the keys back to the list', async () => {
    const h = await started();

    await keepSearch(h, 'sessions');
    expect(h.statusRow()).not.toContain('esc to clear');
    expect(listed(h)).toEqual(SESSIONS);

    await h.press(KEYS.down);
    expect(h.selectedTaskId()).toBe('T-003');
    await h.press('p');
    expect(h.app.resume).toHaveBeenCalledWith('T-003');
    expect(h.frame()).toContain('Tasks matching "sessions"');

    await h.press(KEYS.down);
    expect(h.selectedTaskId()).toBe('T-005');
  });

  it('keeps the filter while a task is open', async () => {
    const h = await started();

    await keepSearch(h, 'archive');
    await h.press(KEYS.enter);
    expect(h.activeTab()).toBe('Overview');
    expect(h.frame()).toContain('Archive sessions');

    await h.press(KEYS.esc);
    expect(listed(h)).toEqual(['T-005']);
  });

  it('enter with empty text shows every task', async () => {
    const h = await started();

    await h.press('/', KEYS.enter);

    expect(listed(h)).toEqual(ALL);
    expect(h.frame()).not.toContain('matching');
    expect(h.statusRow()).not.toContain('esc to clear');
  });

  it.each([
    { name: 'while typing', keys: [KEYS.esc] },
    { name: 'on the list after enter', keys: [KEYS.enter, KEYS.esc] },
  ])('esc $name shows every task and keeps the selection', async ({ keys }) => {
    const h = await started();

    await search(h, 'archive');
    await h.press(...keys);

    expect(listed(h)).toEqual(ALL);
    expect(h.frame()).not.toContain('matching');
    expect(h.selectedTaskId()).toBe('T-005');
    await h.press('?');
    expect(h.frame()).toContain('In the task list');
  });

  it('/ reopens the input with the text of the active search', async () => {
    const h = await started();

    await keepSearch(h, 'sess');
    await h.press('/');
    expect(h.statusRow()).toMatch(/^\/ sess/);

    await h.press('x');
    expect(h.frame()).toContain('No task matches "sessx".');
  });

  it('creating a task clears the search and selects the new task', async () => {
    const h = await started();

    await keepSearch(h, 'archive');
    await h.press('n');
    await h.type('Brand new');
    await h.press(KEYS.enter);
    await h.waitFor(frame => frame.includes('Brief:'));
    await h.press(KEYS.right, KEYS.right, KEYS.enter, KEYS.enter, KEYS.enter);
    await h.waitFor(frame => frame.includes('Created T-006'));

    expect(listed(h)).toEqual([...ALL, 'T-006']);
    expect(h.selectedTaskId()).toBe('T-006');
  });

  it('searches done tasks only while A shows them', async () => {
    const h = await started({}, [...views(), titled('T-006', 'Old sessions', { status: 'done' })]);

    await keepSearch(h, 'old');
    expect(listed(h)).toEqual([]);

    await h.press('A');
    expect(listed(h)).toEqual(['T-006']);
    expect(h.frame()).toContain('Tasks (all) matching "old"');
  });

  it('works with remapped keys', async () => {
    const keyBindings = customKeys({ dashboard: { search: ['F'], 'clear-search': ['C'] } });
    const h = await started({ appProps: { keyBindings } });

    await h.press('F', 'r', 'e', 't', KEYS.enter, KEYS.esc);
    expect(listed(h)).toEqual(['T-004']);

    await h.press('K');
    expect(h.statusRow()).toContain('Clear the search first (press C)');

    await h.press('C');
    expect(listed(h)).toEqual(ALL);
  });
});

describe('TUI task search: selection', () => {
  it('stays on a task that matches and else moves to the first match', async () => {
    const h = await started();
    await h.press(KEYS.down, KEYS.down);
    expect(h.selectedTaskId()).toBe('T-003');

    await search(h, 'sessions');
    expect(h.selectedTaskId()).toBe('T-003');

    await h.press(KEYS.esc);
    await search(h, 'retry');
    expect(h.selectedTaskId()).toBe('T-004');
  });

  it('returns to the selected task after a search with no match', async () => {
    const h = await started();
    await h.press(KEYS.down, KEYS.down);

    await search(h, 'zebra');
    await h.press(KEYS.esc);

    expect(h.selectedTaskId()).toBe('T-003');
  });

  it.each(['paused', 'blocked', 'failed'] as const)('leaves the keys in the search on a %s task', async status => {
    const h = await started({}, [...views(), titled('T-006', 'Zigzag', { status })]);

    await search(h, 'zi');
    expect(h.selectedTaskId()).toBe('T-006');
    await h.press('g');
    expect(h.statusRow()).toMatch(/^\/ zig/);

    await h.press(KEYS.enter, '?');
    expect(h.frame()).toContain('In the task list');
  });
});

describe('TUI task search: reorder keys', () => {
  it.each(['K', 'J', 'T', 'B'])('%s leaves the queue alone and names the key that clears the search', async key => {
    const h = await started({ size: { columns: 80, rows: 24 } });
    await keepSearch(h, 'import');

    await h.press(key);

    expect(h.app.moveQueued).not.toHaveBeenCalled();
    expect(h.statusRow()).toContain('Clear the search first (press esc): it may hide queued tasks.');
    expect(h.frame()).toContain('Tasks matching "import"');
  });

  it('gives the same reason when no task matches, and reorders again after esc', async () => {
    const h = await started();
    await keepSearch(h, 'importx');

    await h.press('J');
    expect(h.statusRow()).toContain('Clear the search first (press esc)');

    await h.press(KEYS.esc, 'J');
    expect(h.app.moveQueued).toHaveBeenCalledWith('T-003', { kind: 'down' });
  });
});
