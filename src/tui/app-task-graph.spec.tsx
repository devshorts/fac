import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskView } from '../engine/engine-contracts.js';
import type { TaskStatus } from '../tasks/task-state.js';

import { taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { customKeys } from '../testing/key-overrides.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';

/** The padding and the fold marker between the mark of a row and its task id. */
const MARKER_CELL = / +(?:[▾▸] )?(?=T-\d{3}$)/;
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
    const { x, y } = this.h.cellOf(` ${taskId}  `);

    return this.h.styledFrame().styleAt(y, x + 1).fg;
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

  /** The fold marker of a task's row. */
  marker(taskId: string): { x: number; y: number } {
    const { x, y } = this.h.cellOf(` ${taskId}  `);

    return { x: x - 1, y };
  }

  /** Each line of the list up to the task id: the tree lines, the mark, a space and the id. */
  tree(): string[] {
    return this.listLines().map(line => (/^.*?T-\d{3}/.exec(line)?.[0] ?? line).replace(MARKER_CELL, ' '));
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

/** Done, running and queued tasks in five unrelated trees. */
function mixedGraph(): TaskView[] {
  const titled = (id: string, title: string, options: TaskViewOptions): TaskView => {
    const view = taskView(id, options);

    return { ...view, task: { ...view.task, title } };
  };

  const done = (id: string, title: string) => titled(id, title, { status: 'done', stage: 'cleanup' });

  const running = (id: string, title: string, dependsOn: string[] = []) =>
    titled(id, title, { status: 'running', stage: 'build', dependsOn });

  return [
    running('T-010', 'Vim editing in the text inputs'),
    running('T-036', 'A stage re-run after pause', ['T-096']),
    done('T-040', 'Stack the task list above the detail'),
    done('T-042', 'Open the task detail in a bottom panel'),
    running('T-045', "Show a task's time per stage", ['T-042', 'T-040']),
    done('T-083', 'See every gate question'),
    titled('T-084', 'Send the gate answers', { status: 'ready', queueRank: 'a0', dependsOn: ['T-083', 'T-091'] }),
    running('T-091', 'Pick gate answers', ['T-083']),
    done('T-096', 'Output-written check'),
  ];
}

describe('TUI task graph: drawing', () => {
  it('draws each task under the one it waits for, and tasks that wait for nothing at the left edge', async () => {
    const screen = await GraphScreen.open(mixedGraph(), { size: { columns: 120, rows: 40 } });

    await expect(`${screen.listLines().join('\n')}\n`).toMatchFileSnapshot('./__snapshots__/task-graph.mixed.txt');
  });

  it('switches to the graph and back with v', async () => {
    const { h } = await GraphScreen.open(chain());
    expect(h.frame()).toContain(GRAPH_TITLE);
    expect(h.frame()).toMatch(/^│ ○ {10}▾ T-001 {2}plan {2}queued {3}Task T-001 /m);
    expect(h.frame()).toMatch(/^│ └─ ○ {7}▾ T-002 {2}plan {2}waiting {2}Task T-002 /m);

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
      tree: ['○ T-001', '├─ ○ T-002', '└─ ○ T-003'],
    },
    {
      shape: 'puts a task that waits for two under the first',
      views: [queued('T-001', 0), queued('T-002', 1), queued('T-003', 2, { dependsOn: ['T-001', 'T-002'] })],
      tree: ['○ T-001', '└─ ○ T-003', '○ T-002'],
    },
    {
      shape: 'gives unrelated chains their own trees',
      views: [
        queued('T-001', 0),
        queued('T-002', 1, { dependsOn: ['T-001'] }),
        queued('T-003', 2),
        queued('T-004', 3, { dependsOn: ['T-003'] }),
      ],
      tree: ['○ T-001', '└─ ○ T-002', '○ T-003', '└─ ○ T-004'],
    },
  ])('$shape', async ({ views, tree }) => {
    const screen = await GraphScreen.open(views);

    expect(screen.tree()).toEqual(tree);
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
  it('moves row by row, scrolls to the selection and opens the task', async () => {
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

  it('selects the clicked row and moves with the wheel', async () => {
    const screen = await GraphScreen.open(longGraph());
    const { h } = screen;

    const third = h.cellOf('T-003');
    await h.click({ x: 2, y: third.y });
    expect(h.selectedTaskId()).toBe('T-003');

    await h.wheel('down', third);
    expect(h.selectedTaskId()).toBe('T-004');
  });

  it('follows the selected task when a reload moves its row', async () => {
    const screen = await GraphScreen.open([queued('T-001', 0), queued('T-002', 1), queued('T-003', 2)], {
      appProps: { pollMs: 20 },
    });

    await screen.h.press(KEYS.down);
    expect(screen.tree()).toEqual(['○ T-001', '○ T-002', '○ T-003']);

    screen.h.app.replaceView(queued('T-001', 0, { dependsOn: ['T-002', 'T-003'] }));
    await screen.h.waitForReload();

    expect(screen.tree()).toEqual(['○ T-002', '└─ ○ T-001', '○ T-003']);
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
    expect(screen.tree()).toEqual(['○ T-002']);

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

    expect(screen.tree()).toEqual(['○ T-002']);
    expect(screen.h.statusRow()).toContain('The graph shows done tasks only while an open task waits for them.');
  });
});

/** A chain whose third task is at `status`. */
function chainWithThird(status: TaskStatus): TaskView[] {
  const [first, second, , fourth] = chain();
  const third = taskView('T-003', { status, dependsOn: ['T-002'] });

  return [first, second, third, fourth].filter(view => view !== undefined);
}

describe('TUI task graph: folding', () => {
  it('hides the same rows with space and with a click on the marker, and shows them again', async () => {
    const screen = await GraphScreen.open(chain());
    const { h } = screen;
    const open = screen.listLines();

    await h.press(' ');
    const byKey = screen.listLines();
    expect(byKey).toEqual([expect.stringMatching(/^○ ▸ T-001 {2}plan {2}queued {2}3 hidden Task T-001$/)]);

    await h.press(' ');
    expect(screen.listLines()).toEqual(open);

    await h.click(screen.marker('T-001'));
    expect(screen.listLines()).toEqual(byKey);

    await h.click(screen.marker('T-001'));
    expect(screen.listLines()).toEqual(open);
  });

  it('collapses everything with z and restores the rows with a second z', async () => {
    const screen = await GraphScreen.open([
      ...chain(),
      queued('T-005', 4),
      queued('T-006', 5, { dependsOn: ['T-005'] }),
    ]);

    const open = screen.listLines();

    await screen.h.press('z');
    expect(screen.tree()).toEqual(['○ T-001', '○ T-005']);

    await screen.h.press('z');
    expect(screen.listLines()).toEqual(open);
  });

  it('keeps a nested task collapsed when the row above it expands, and z then expands it', async () => {
    const screen = await GraphScreen.open(chain());

    await screen.h.press('z', ' ');
    expect(screen.tree()).toEqual(['○ T-001', '└─ ○ T-002']);

    await screen.h.press('z');
    expect(screen.tree()).toHaveLength(4);
  });

  it('moves the selection when the wheel turns over a marker', async () => {
    const screen = await GraphScreen.open(chain());

    await screen.h.wheel('down', screen.marker('T-001'));

    expect(screen.h.selectedTaskId()).toBe('T-002');
    expect(screen.tree()).toHaveLength(4);
  });

  it('leaves the selection alone when a marker click hides other tasks', async () => {
    const screen = await GraphScreen.open(chain());

    await screen.h.click(screen.marker('T-003'));

    expect(screen.h.selectedTaskId()).toBe('T-001');
    expect(screen.tree()).toEqual(['○ T-001', '└─ ○ T-002', '   └─ ○ T-003']);
  });

  it('shows ! when a hidden task needs a person', async () => {
    const screen = await GraphScreen.open(chainWithThird('blocked'));

    await screen.h.press('z');

    expect(screen.listLines()).toEqual([expect.stringMatching(/ 3 hidden ! Task T-001$/)]);
  });

  it('does not highlight a task that waits for a hidden task and a visible one', async () => {
    const screen = await GraphScreen.open([
      queued('T-001', 0),
      queued('T-002', 1, { dependsOn: ['T-001'] }),
      queued('T-003', 2),
      queued('T-004', 3, { dependsOn: ['T-003', 'T-002'] }),
    ]);

    await screen.h.press(' ');
    expect(screen.tree()).toEqual(['○ T-001', '○ T-003', '└─ ○ T-004']);
    expect(screen.idColor('T-004')).toBe(PALETTE.bright);

    await screen.h.press(KEYS.down, KEYS.down);
    expect(screen.h.selectedTaskId()).toBe('T-004');
    expect(['T-001', 'T-003'].map(id => screen.idColor(id))).toEqual([PALETTE.cyan, PALETTE.cyan]);
  });

  it('hides a task with the first one it waits for, though it also waits for a visible one', async () => {
    const screen = await GraphScreen.open([
      queued('T-001', 0),
      queued('T-002', 1),
      queued('T-003', 2, { dependsOn: ['T-001', 'T-002'] }),
    ]);

    await screen.h.press(' ');

    expect(screen.tree()).toEqual(['○ T-001', '○ T-002']);
    expect(screen.listLines()[0]).toContain(' 1 hidden Task T-001');
  });

  it('says why a fold key does nothing', async () => {
    const { h } = await GraphScreen.open(chain());

    await h.press(KEYS.down, KEYS.down, KEYS.down, ' ');
    expect(h.statusRow()).toContain('No task is under T-004 in the graph.');

    await h.press('/', ...'task'.split(''), KEYS.enter, 'z');
    expect(h.statusRow()).toContain('Clear the search first (press esc): it shows every match.');

    await h.press(KEYS.esc, 'v', ' ');
    expect(h.statusRow()).toContain('Press v to show the task graph first.');
  });
});

describe('TUI task graph: folds that stay', () => {
  it('keeps a task collapsed through a reload that adds a task under it, and through opening it', async () => {
    const screen = await GraphScreen.open([...chain(), queued('T-005', 4)], { appProps: { pollMs: 20 } });
    const { h } = screen;
    await h.press(' ');
    expect(screen.tree()).toEqual(['○ T-001', '○ T-005']);

    h.app.replaceView(queued('T-005', 4, { dependsOn: ['T-004'] }));
    await h.waitForReload();
    expect(screen.listLines()).toEqual([expect.stringContaining(' 4 hidden Task T-001')]);

    await h.press(KEYS.enter);
    expect(h.activeTab()).toBe('Overview');
    await h.press(KEYS.esc);
    expect(screen.listLines()).toEqual([expect.stringContaining(' 4 hidden Task T-001')]);
  });

  it('keeps folds while the flat list is browsed', async () => {
    const screen = await GraphScreen.open(chain());

    await screen.h.press(' ', 'v', KEYS.down, KEYS.down, 'v');

    expect(screen.tree()).toEqual(['○ T-001']);
    expect(screen.h.selectedTaskId()).toBe('T-001');
  });

  it('shows the collapsed row selected for a task it hides, and the task again once expanded', async () => {
    const screen = await GraphScreen.open(chain());
    const { h } = screen;
    await h.press(KEYS.down, KEYS.down);
    expect(h.selectedTaskId()).toBe('T-003');

    await h.click(screen.marker('T-001'));
    expect(h.selectedTaskId()).toBe('T-001');

    await h.press('/', ...'task'.split(''), KEYS.enter);
    expect(h.selectedTaskId()).toBe('T-003');
    await h.press(KEYS.esc);
    expect(h.selectedTaskId()).toBe('T-001');

    await h.press(' ');
    expect(h.selectedTaskId()).toBe('T-003');
  });

  it('selects the collapsed row when a reload moves the selected task under it', async () => {
    const screen = await GraphScreen.open([...chain(), queued('T-005', 4)], { appProps: { pollMs: 20 } });
    const { h } = screen;
    await h.press(' ', KEYS.down);
    expect(h.selectedTaskId()).toBe('T-005');

    h.app.replaceView(queued('T-005', 4, { dependsOn: ['T-004'] }));
    await h.waitForReload();
    expect(h.selectedTaskId()).toBe('T-001');

    await h.press(' ');
    expect(h.selectedTaskId()).toBe('T-005');
  });

  it('expands to a match that is clicked during a search', async () => {
    const screen = await GraphScreen.open(chain());
    const { h } = screen;

    await h.press('z', '/', ...'task'.split(''), KEYS.enter);
    await h.click(h.cellOf('T-003'));
    await h.press(KEYS.esc);

    expect(h.selectedTaskId()).toBe('T-003');
    expect(screen.tree()).toEqual(['○ T-001', '└─ ○ T-002', '   └─ ○ T-003']);
  });
});

describe('TUI task graph: a gate raised on a hidden task', () => {
  it('expands every row that hides the task and selects it', async () => {
    const screen = await GraphScreen.open(chain(), { appProps: { pollMs: 20 } });
    await screen.h.press('z');
    expect(screen.tree()).toEqual(['○ T-001']);

    screen.h.app.replaceView(taskView('T-003', { status: 'awaiting_gate', dependsOn: ['T-002'] }));
    await screen.h.waitForReload();

    expect(screen.h.selectedTaskId()).toBe('T-003');
    expect(screen.tree()).toEqual(['○ T-001', '└─ ○ T-002', '   └─ ◐ T-003']);
  });

  it('only shows ! while the prompt has the keys', async () => {
    const [, ...waiting] = chain();

    const screen = await GraphScreen.open([taskView('T-001', { status: 'running' }), ...waiting], {
      appProps: { pollMs: 20 },
    });

    const { h } = screen;
    await h.press(' ', 'm');
    await h.type('hold on');

    h.app.replaceView(taskView('T-003', { status: 'awaiting_gate', dependsOn: ['T-002'] }));
    await h.waitForReload();

    expect(screen.listLines()).toEqual([expect.stringContaining(' 3 hidden ! Task T-001')]);
    expect(h.frame()).toContain('hold on');
    expect(h.footerRow()).toContain('esc leave prompt');
  });
});

/** chain() collapsed under T-001, and the prompt of the running T-005 with `hold on` in it. */
async function typingBesideCollapsedChain(): Promise<GraphScreen> {
  const screen = await GraphScreen.open([...chain(), taskView('T-005', { status: 'running' })], {
    appProps: { pollMs: 20 },
  });

  const { h } = screen;
  await h.click(screen.marker('T-001'));
  await h.click({ x: 2, y: h.cellOf('T-005').y });
  await h.press('m');
  await h.type('hold on');
  expect(h.selectedTaskId()).toBe('T-005');

  return screen;
}

describe('TUI task graph: the prompt of a task that gets hidden', () => {
  it('loses the keys, and does not take them back when the task shows again', async () => {
    const screen = await GraphScreen.open(chainWithThird('blocked'));
    const { h } = screen;
    await h.press(KEYS.down, KEYS.down);
    expect(h.footerRow()).toContain('esc leave prompt');

    await h.click(screen.marker('T-001'));
    expect(h.selectedTaskId()).toBe('T-001');
    expect(h.footerRow()).not.toContain('esc leave prompt');
    expect(h.statusRow()).not.toContain('left the list');

    await h.press('s');
    expect(h.app.stop.mock.calls.map(([taskId]) => taskId)).toEqual(['T-001']);

    await h.press(' ');
    expect(h.selectedTaskId()).toBe('T-003');
    expect(h.footerRow()).not.toContain('esc leave prompt');
  });

  it("drops typed keys after a reload hides the prompt's task under a collapsed row", async () => {
    const screen = await typingBesideCollapsedChain();
    const { h } = screen;

    h.app.replaceView(taskView('T-005', { status: 'running', dependsOn: ['T-004'] }));
    await h.waitForReload();
    await h.press('s', 'p');

    expect(h.selectedTaskId()).toBe('T-001');
    expect(h.app.stop).not.toHaveBeenCalled();
    expect(h.app.pause).not.toHaveBeenCalled();
    expect(h.statusRow()).toContain('T-005 left the list: press esc');
    expect(h.footerRow()).toContain('use the list keys');

    await h.press(KEYS.esc, 'm');
    expect(h.footerRow()).toContain('esc leave prompt');
    expect(h.frame()).not.toContain('hold on');

    await h.press(KEYS.esc, ' ');
    await h.click({ x: 2, y: screen.marker('T-005').y });
    await h.press('m');
    expect(h.selectedTaskId()).toBe('T-005');
    expect(h.frame()).toMatch(/hold on(?!s|p)/);
  });

  it('keeps dropping keys when the same reload raises a gate on a hidden task', async () => {
    const { h } = await typingBesideCollapsedChain();

    h.app.replaceView(taskView('T-005', { status: 'running', dependsOn: ['T-004'] }));
    h.app.replaceView(taskView('T-003', { status: 'awaiting_gate', dependsOn: ['T-002'] }));
    await h.waitForReload();

    expect(h.selectedTaskId()).toBe('T-001');
    expect(h.footerRow()).toContain('use the list keys');
  });
});
