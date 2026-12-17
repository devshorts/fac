import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';

import { taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { customKeys } from '../testing/key-overrides.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';

const GRAPH_TITLE = 'Tasks (graph)';

/** The dashboard over `views`, switched to the graph. */
class GraphScreen {
  private constructor(readonly h: TuiHarness) {}

  static async open(views: TaskView[], options: TuiHarnessOptions = {}): Promise<GraphScreen> {
    const h = TuiHarness.create(views, options);

    onTestFinished(() => {
      h.dispose();
    });

    await h.start();
    await h.press('v');

    return new GraphScreen(h);
  }

  /** Foreground of a task's id in the list. */
  idColor(taskId: string): string | undefined {
    const { x, y } = this.h.cellOf(`  ${taskId}  `);

    return this.h.styledFrame().styleAt(y, x + 2).fg;
  }

  /** Each line of the list up to the task id: the lanes, then the id of a task row. */
  lanes(): string[] {
    return this.listLines().map(line => /^.*?T-\d{3}/.exec(line)?.[0] ?? line);
  }

  /** The lines inside the list card, under its title. */
  listLines(): string[] {
    const rows = this.h.frame().split('\n');
    const top = this.h.cellOf(GRAPH_TITLE).y + 1;
    const bottom = rows.findIndex((row, index) => index > top && row.startsWith('╰'));

    return rows
      .slice(top, bottom)
      .map(row => row.slice(2, -1).trimEnd())
      .filter(row => row !== '');
  }
}

/** Queued in the order given. */
function queued(id: string, rank: number, options: Partial<TaskViewOptions> = {}): TaskView {
  return taskView(id, { status: 'ready', queueRank: `a${rank.toString(36)}`, ...options });
}

/** T-002 waits for T-001, T-003 for T-002, T-004 for T-003. */
function chain(): TaskView[] {
  return [
    queued('T-001', 0),
    queued('T-002', 1, { dependsOn: ['T-001'] }),
    queued('T-003', 2, { dependsOn: ['T-002'] }),
    queued('T-004', 3, { dependsOn: ['T-003'] }),
  ];
}

/** T-002 and T-003 wait for T-001; T-004 to T-030 wait for nothing. */
function longGraph(): TaskView[] {
  return Array.from({ length: 30 }, (_, index) => {
    const dependsOn = index === 1 || index === 2 ? ['T-001'] : [];

    return queued(`T-${String(index + 1).padStart(3, '0')}`, index, { dependsOn });
  });
}

describe('TUI task graph: drawing', () => {
  it('switches to the graph and back with v', async () => {
    const { h } = await GraphScreen.open(chain());
    expect(h.frame()).toContain(GRAPH_TITLE);
    expect(h.frame()).toMatch(/^│ o {2}T-001 {2}plan {2}queued {3}Task T-001 /m);
    expect(h.frame()).toMatch(/^│ o {2}T-002 {2}plan {2}waiting {2}Task T-002 /m);

    await h.press('v');

    expect(h.frame()).not.toContain(GRAPH_TITLE);
    expect(h.frame()).toMatch(/^│ {2}1 T-001 /m);
  });

  it.each([
    {
      shape: 'branches to the tasks that wait for one task',
      views: [
        queued('T-001', 0),
        queued('T-002', 1, { dependsOn: ['T-001'] }),
        queued('T-003', 2, { dependsOn: ['T-001'] }),
      ],
      lanes: ['o    T-001', '|\\', 'o |  T-002', '  o  T-003'],
    },
    {
      shape: 'joins where a task waits for two',
      views: [queued('T-001', 0), queued('T-002', 1), queued('T-003', 2, { dependsOn: ['T-001', 'T-002'] })],
      lanes: ['o    T-001', '| o  T-002', '|/', 'o    T-003'],
    },
    {
      shape: 'gives unrelated chains their own lines',
      views: [
        queued('T-001', 0),
        queued('T-002', 1, { dependsOn: ['T-001'] }),
        queued('T-003', 2),
        queued('T-004', 3, { dependsOn: ['T-003'] }),
      ],
      lanes: ['o    T-001', 'o    T-002', '  o  T-003', '  o  T-004'],
    },
  ])('$shape', async ({ views, lanes }) => {
    const screen = await GraphScreen.open(views);

    expect(screen.lanes()).toEqual(lanes);
  });

  it('highlights only the tasks one line away from the selected one', async () => {
    const screen = await GraphScreen.open(chain());

    await screen.h.press(KEYS.down);

    expect(screen.h.selectedTaskId()).toBe('T-002');
    expect(['T-001', 'T-003'].map(id => screen.idColor(id))).toEqual([PALETTE.cyan, PALETTE.cyan]);
    expect(screen.idColor('T-004')).toBe(PALETTE.bright);
  });

  it('names the parent of a split task once that parent is done', async () => {
    const screen = await GraphScreen.open([
      taskView('T-001', { status: 'done' }),
      queued('T-002', 0, { parent: 'T-001' }),
      queued('T-003', 1, { parent: 'T-002' }),
    ]);

    const [landed, open] = screen.listLines();

    expect(landed).toMatch(/Task T-002 \(part of T-001\)$/);
    expect(open).toMatch(/Task T-003$/);
  });

  it.each([
    { name: 'names the key for a new task', keys: customKeys({}), text: 'No open tasks. Press n to create one.' },
    {
      name: 'names the command when no key is bound',
      keys: customKeys({ dashboard: { new: [] } }),
      text: 'No open tasks. Run fac new to create one.',
    },
  ])('$name when no task is open', async ({ keys, text }) => {
    const screen = await GraphScreen.open([taskView('T-001', { status: 'done' })], { appProps: { keyBindings: keys } });

    expect(screen.listLines()).toEqual([text]);
  });
});

describe('TUI task graph: as a list', () => {
  it('moves over link lines, scrolls to the selection and opens the task', async () => {
    const { h } = await GraphScreen.open(longGraph(), { size: { columns: 100, rows: 24 } });

    await h.press(KEYS.down);
    expect(h.selectedTaskId()).toBe('T-002');
    await h.press(KEYS.up);
    expect(h.selectedTaskId()).toBe('T-001');

    await h.press(...Array.from({ length: 20 }, () => KEYS.down));
    expect(h.selectedTaskId()).toBe('T-021');

    await h.press(KEYS.enter);
    expect(h.activeTab()).toBe('Overview');
    expect(h.frame()).toContain('T-021');

    await h.press(KEYS.esc);
    expect(h.frame()).toContain(GRAPH_TITLE);
    expect(h.selectedTaskId()).toBe('T-021');
  });

  it('selects the clicked row, ignores a click on a link line and moves with the wheel', async () => {
    const screen = await GraphScreen.open(longGraph());
    const { h } = screen;

    const third = h.cellOf('T-003');
    await h.click({ x: 2, y: third.y });
    expect(h.selectedTaskId()).toBe('T-003');

    await h.click(h.cellOf('|\\'));
    expect(h.selectedTaskId()).toBe('T-003');

    await h.wheel('down', third);
    expect(h.selectedTaskId()).toBe('T-004');
  });

  it('follows the selected task when a reload moves its row', async () => {
    const screen = await GraphScreen.open([queued('T-001', 0), queued('T-002', 1), queued('T-003', 2)], {
      appProps: { pollMs: 20 },
    });

    await screen.h.press(KEYS.down);
    expect(screen.lanes()).toEqual(['o    T-001', '  o  T-002', 'o    T-003']);

    screen.h.app.replaceView(queued('T-001', 0, { dependsOn: ['T-002', 'T-003'] }));
    await screen.h.waitForReload();

    expect(screen.lanes()).toEqual(['o    T-002', '| o  T-003', '|/', 'o    T-001']);
    expect(screen.h.selectedTaskId()).toBe('T-002');
  });

  it('returns to the selected task when the graph does not draw it', async () => {
    const { h } = await GraphScreen.open([
      taskView('T-001', { status: 'done' }),
      queued('T-002', 0),
      queued('T-003', 1),
    ]);

    await h.press('v', 'A', KEYS.down, KEYS.down);
    expect(h.selectedTaskId()).toBe('T-001');

    await h.press('v');
    expect(h.selectedTaskId()).toBe('T-002');

    await h.press('v');
    expect(h.selectedTaskId()).toBe('T-001');
  });
});

describe('TUI task graph: search and done tasks', () => {
  it('lists the flat matches during a search and the graph again once it is cleared', async () => {
    const { h } = await GraphScreen.open([taskView('T-001', { status: 'done' }), ...chain().slice(1)]);

    await h.press('/', ...'task'.split(''), KEYS.enter, 'A');
    expect(h.frame()).toContain('Tasks (all) matching "task"');
    expect(h.frame()).toContain('Queue');
    expect(h.frame()).toContain('Done');
    expect(h.frame()).toMatch(/^│ {4}T-001 /m);

    await h.press(KEYS.esc);
    expect(h.frame()).toContain(GRAPH_TITLE);
    expect(h.frame()).not.toContain('(all)');
  });

  it('shows a done task that no open task waits for among the matches only', async () => {
    const screen = await GraphScreen.open([taskView('T-001', { status: 'done' }), queued('T-002', 0)]);
    expect(screen.lanes()).toEqual(['o  T-002']);

    await screen.h.press('/', ...'001'.split(''), KEYS.enter, 'A');

    expect(screen.h.frame()).toMatch(/^│ {4}T-001 .*done/m);
  });

  it('says what v does while a search is active', async () => {
    const { h } = await GraphScreen.open(chain());
    await h.press('v', '/', ...'task'.split(''), KEYS.enter);

    await h.press('v');
    expect(h.statusRow()).toContain('The graph shows once the search is cleared (press esc).');
    expect(h.frame()).toContain('Tasks matching "task"');

    await h.press('v');
    expect(h.statusRow()).toContain('The flat list stays once the search is cleared (press esc).');
  });

  it('keeps the graph and says why when A is pressed', async () => {
    const screen = await GraphScreen.open([taskView('T-001', { status: 'done' }), queued('T-002', 0)]);

    await screen.h.press('A');

    expect(screen.lanes()).toEqual(['o  T-002']);
    expect(screen.h.statusRow()).toContain('The graph shows done tasks only while an open task waits for them.');
  });
});
