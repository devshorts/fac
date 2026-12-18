import { describe, expect, it, onTestFinished } from 'vitest';

import type { ScriptedRun } from '../testing/fake-runner.js';
import type { TuiAppProps } from './app.js';
import type { LayoutNode, UiLayout } from './layout/layout-schema.js';

import { DriverHarness } from '../testing/driver-harness.js';
import { customKeys } from '../testing/key-overrides.js';
import { column, pane, row, treeOf } from '../testing/layout-trees.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { UiConfigFixture } from '../testing/ui-config-fixture.js';
import { DEFAULT_KEY_BINDINGS } from './key-binding-set.js';
import { LayoutAgent } from './layout/agent/layout-agent.js';
import { DEFAULT_LAYOUT } from './layout/default-layout.js';
import { openLayoutFiles } from './layout/layout-files.js';
import { SavedLayoutSource } from './layout/layout-source.js';
import { LayoutStore } from './layout/layout-store.js';

const LIST = pane('task-list');
const DETAIL = pane('task-detail');
const SIDE_BY_SIDE = dashboardOf(row(LIST, DETAIL));
const DETAIL_FIRST = dashboardOf(column(DETAIL, LIST));
const INVALID = dashboardOf(row(LIST, DETAIL, { ratio: 2 }));
const WORKING = 'Changing the layout...';
const NEW_TASK_HINT = 'New task: type what it should do';
const BROKEN_YAML = 'layout: [\n';

function dashboardOf(dashboard: LayoutNode): UiLayout {
  return { ...DEFAULT_LAYOUT, dashboard };
}

function saying(reply: unknown): ScriptedRun {
  return { turns: [{ text: JSON.stringify(reply) }] };
}

function changing(layout: UiLayout, summary = 'Moved the list.'): ScriptedRun {
  return saying({ kind: 'change', summary, layout });
}

const DECLINING = saying({ kind: 'decline', reason: 'No widget shows a clock.', taskTitle: 'Add a clock widget' });

/** A run that ends only when the test releases it. */
class HeldRun {
  private readonly ended: Promise<void>;
  private readonly opened: Promise<void>;
  constructor(private readonly run: ScriptedRun) {
    this.opened = new Promise(resolve => {
      this.open = resolve;
    });

    this.ended = new Promise(resolve => {
      this.markEnded = resolve;
    });

    onTestFinished(() => {
      this.open();
    });
  }

  /** Lets the run end and waits until its reply had the chance to be applied. */
  async release(): Promise<void> {
    this.open();
    await this.ended;
    await new Promise(resolve => setImmediate(resolve));
  }

  scripted(): ScriptedRun {
    const turns = this.run.turns.map(turn => ({ ...turn, during: () => this.opened }));

    return {
      ...this.run,
      turns,
      after: () => {
        this.markEnded();
      },
    };
  }

  private markEnded: () => void = () => undefined;

  private open: () => void = () => undefined;
}

type SceneProps = Partial<Pick<TuiAppProps, 'editMode' | 'keyBindings'>>;

/** The TUI over the real engine, two held tasks and a saved layout; only the agent is faked, and no poll runs. */
class LayoutScene {
  readonly h: DriverHarness;
  readonly tui: TuiHarness;

  private constructor(
    readonly ui: UiConfigFixture,
    private readonly props: SceneProps
  ) {
    const personas = [{ name: 'arranger', description: 'Arranges', permissions: 'none' as const, prompt: 'Arrange.' }];
    const stages = [{ name: 'ship', description: 'Ship it', run: 'echo ship' }];
    this.h = DriverHarness.create({ workflow: { stages, layoutPersona: 'arranger' }, personas });
    this.h.newTask('Add login');
    this.h.newTask('Add logout');
    const layoutFiles = openLayoutFiles(ui.paths);

    this.tui = TuiHarness.over(this.h.app, {
      size: { columns: 160, rows: 40 },
      uiPreferencesFile: ui.uiFile,
      appProps: {
        layouts: new SavedLayoutSource(layoutFiles),
        layoutChanges: new LayoutStore(layoutFiles),
        layoutAgent: new LayoutAgent({ app: this.h.app, userConfig: ui.paths }),
        ...props,
      },
    });

    onTestFinished(async () => {
      this.tui.dispose();
      await this.h.dispose();
    });
  }

  static async open(ui = UiConfigFixture.create(), props: SceneProps = {}): Promise<LayoutScene> {
    const scene = new LayoutScene(ui, props);
    await scene.tui.start();

    return scene;
  }

  /** Sends a request whose runs are scripted, one run per reply. */
  async ask(request: string, ...runs: readonly ScriptedRun[]): Promise<void> {
    const { keyBindings = DEFAULT_KEY_BINDINGS } = this.props;
    this.h.runner.enqueue(...runs);
    await this.tui.press(keyBindings.firstKey('ask-layout', 'dashboard') ?? '');
    await this.tui.type(request);
    await this.tui.press(KEYS.enter);
  }

  /** The top left corner of every pane: the arrangement on screen. */
  corners(): string[] {
    return this.tui
      .frame()
      .split('\n')
      .flatMap((text, y) => Array.from(text.matchAll(/╭/g), match => `${match.index},${y}`));
  }

  async shows(text: string): Promise<void> {
    await this.tui.waitFor(() => this.tui.statusRow().includes(text));
  }

  statusColor(): string | undefined {
    const frame = this.tui.styledFrame();

    return frame.styleAt(frame.rows.length - 2, 0).fg;
  }
}

describe('asking for a layout from the TUI', () => {
  it('shows the new layout at once and undoes it with the key it names', async () => {
    const s = await LayoutScene.open();
    const before = s.corners();

    await s.ask('Put them side by side', changing(SIDE_BY_SIDE));
    await s.shows('Layout changed (U undoes it): Moved the list.');

    expect(s.corners()).toEqual(['0,0', expect.stringMatching(/^\d+,0$/)]);

    await s.tui.press('U');

    expect(s.corners()).toEqual(before);
    expect(s.tui.statusRow()).toContain('Restored the layout before.');
  });

  it('changes the tabs of an open task view', async () => {
    const s = await LayoutScene.open();
    await s.tui.press(KEYS.enter);
    expect(s.tui.activeTab()).toBe('Overview');

    await s.ask('Only the chat', changing(treeOf(['Talk', pane('chat')])));
    await s.shows('Layout changed');

    expect(s.tui.activeTab()).toBe('Talk');
  });

  it('keeps the screen and the keys while the agent works', async () => {
    const s = await LayoutScene.open();
    const before = s.corners();
    const held = new HeldRun(changing(SIDE_BY_SIDE));

    await s.ask('Put them side by side', held.scripted());

    expect(s.tui.statusRow()).toContain(`${WORKING} E stops it.`);
    expect(s.corners()).toEqual(before);

    const selected = s.tui.selectedTaskId();
    await s.tui.press(KEYS.down);
    expect(s.tui.selectedTaskId()).not.toBe(selected);

    await s.tui.press(KEYS.esc);
    expect(s.tui.statusRow()).toContain(WORKING);

    await held.release();
    await s.shows('Layout changed');
  });

  it.each([
    { name: 'declines', runs: [DECLINING], text: 'No widget shows a clock.', red: false },
    {
      name: 'fails',
      runs: [{ ...changing(SIDE_BY_SIDE), exitCode: 1 }],
      text: 'The arranger agent exited with code 1',
      red: true,
    },
    {
      name: 'returns only invalid trees',
      runs: [changing(INVALID), changing(INVALID), changing(INVALID)],
      text: 'Layout unchanged: dashboard.ratio: ',
      red: true,
    },
  ])('changes nothing when the agent $name', async ({ runs, text, red }) => {
    const s = await LayoutScene.open();
    await s.tui.press('0');
    const plain = s.statusColor();
    const before = { corners: s.corners(), files: s.ui.contents() };

    await s.ask('Add a clock', ...runs);
    await s.shows(text);

    expect({ corners: s.corners(), files: s.ui.contents() }).toEqual(before);
    expect(s.statusColor() !== plain).toBe(red);
  });

  it('builds on the result of the request before', async () => {
    const s = await LayoutScene.open();
    await s.ask('Put them side by side', changing(SIDE_BY_SIDE, 'First.'));
    await s.shows('First.');

    await s.ask('Now stack them', changing(DETAIL_FIRST, 'Second.'));
    await s.shows('Second.');

    expect(s.h.runner.runs[1]?.request.firstMessage).toContain(JSON.stringify(SIDE_BY_SIDE, null, 2));
  });

  it('names rebound keys and leaves out unbound ones', async () => {
    const rebound = await LayoutScene.open(UiConfigFixture.create(), {
      keyBindings: customKeys({ dashboard: { 'ask-layout': ['Z'], 'undo-layout': ['Y'] } }),
    });

    const unbound = await LayoutScene.open(UiConfigFixture.create(), {
      keyBindings: customKeys({ dashboard: { 'undo-layout': [] } }),
    });

    const held = new HeldRun(changing(SIDE_BY_SIDE));

    await rebound.ask('Put them side by side', held.scripted());
    expect(rebound.tui.statusRow()).toContain(`${WORKING} Z stops it.`);
    await held.release();
    await unbound.ask('Put them side by side', changing(SIDE_BY_SIDE));

    await rebound.shows('Layout changed (Y undoes it): Moved the list.');
    await unbound.shows('Layout changed: Moved the list.');
  });
});

describe('the task offered for a missing widget', () => {
  it('fills in the text of the next new task, once', async () => {
    const s = await LayoutScene.open();
    await s.ask('Add a clock', DECLINING);
    await s.shows('Layout unchanged (n files a task for it): No widget shows a clock.');

    await s.tui.press('n');
    expect(s.tui.frame()).toContain('> Add a clock widget');

    await s.tui.press(KEYS.esc, 'n');
    expect(s.tui.statusRow()).toContain(NEW_TASK_HINT);
    expect(s.tui.frame()).not.toContain('Add a clock widget');
  });

  it('goes when the next request is sent', async () => {
    const s = await LayoutScene.open();
    await s.ask('Add a clock', DECLINING);
    await s.shows('No widget shows a clock.');
    await s.ask('Put them side by side', changing(SIDE_BY_SIDE));
    await s.shows('Layout changed');

    await s.tui.press('n');

    expect(s.tui.statusRow()).toContain(NEW_TASK_HINT);
    expect(s.tui.frame()).not.toContain('Add a clock widget');
  });
});

describe('the input of the request', () => {
  it('asks nothing after esc or for an empty text', async () => {
    const s = await LayoutScene.open();

    await s.tui.press('E');
    expect(s.tui.statusRow()).toContain('Change the layout:');
    await s.tui.type('half a wish');
    await s.tui.press(KEYS.esc);
    expect(s.tui.statusRow()).toContain('Cancelled.');

    await s.tui.press('E', ' ', KEYS.enter);
    expect(s.tui.statusRow()).toContain('Cancelled (empty).');

    expect(s.h.runner.runs).toEqual([]);
  });

  it('takes vim keys in vim mode', async () => {
    const s = await LayoutScene.open(UiConfigFixture.create(), { editMode: 'vim' });

    await s.tui.press('E');
    expect(s.tui.statusRow()).toContain('-- INSERT --');

    await s.tui.press(KEYS.esc);
    expect(s.tui.statusRow()).toContain('-- NORMAL --');

    await s.tui.press(KEYS.esc);
    expect(s.tui.statusRow()).toContain('Cancelled.');
  });
});

describe('stopping the layout agent', () => {
  it('applies nothing after the ask key', async () => {
    const s = await LayoutScene.open();
    const before = s.corners();
    const held = new HeldRun(changing(SIDE_BY_SIDE));
    await s.ask('Put them side by side', held.scripted());

    await s.tui.press('E');
    expect(s.tui.statusRow()).toContain('Layout request stopped.');

    await held.release();
    await s.tui.press(KEYS.down);

    expect(s.tui.statusRow()).toContain('Layout request stopped.');
    expect(s.corners()).toEqual(before);
    expect(s.ui.contents()).toEqual({ ui: undefined, history: undefined });
  });

  it('applies nothing after the TUI quits', async () => {
    const s = await LayoutScene.open();
    const held = new HeldRun(changing(SIDE_BY_SIDE));
    await s.ask('Put them side by side', held.scripted());

    await s.tui.press('q');
    await held.release();

    expect(s.ui.contents()).toEqual({ ui: undefined, history: undefined });
  });
});

describe('restoring the default layout', () => {
  it('brings back the default panes and divider, and undo takes that back', async () => {
    const fresh = await LayoutScene.open();
    const ui = UiConfigFixture.create();
    ui.store().apply(SIDE_BY_SIDE);
    const s = await LayoutScene.open(ui);
    await s.tui.press('>');
    const moved = s.corners();

    await s.tui.press('0');

    expect(s.corners()).toEqual(fresh.corners());
    expect(s.tui.statusRow()).toContain('Restored the default layout (U takes it back).');

    await s.tui.press('U');

    expect(s.corners()).toEqual(moved);
  });

  it('replaces an invalid saved layout', async () => {
    const fresh = await LayoutScene.open();
    const ui = UiConfigFixture.create();
    ui.store().apply(SIDE_BY_SIDE);
    ui.writeUi('layout: {}\n');
    const s = await LayoutScene.open(ui);
    expect(s.corners()).not.toEqual(fresh.corners());

    await s.tui.press('0');

    expect(s.corners()).toEqual(fresh.corners());
    expect(s.tui.statusRow()).toContain('Restored the default layout');
  });

  it.each([
    { key: '0', history: true, text: 'invalid YAML' },
    { key: '0', history: false, text: 'invalid YAML' },
    { key: 'U', history: true, text: 'invalid YAML' },
    { key: 'U', history: false, text: 'No earlier layout. 0 restores the default.' },
  ])('changes nothing with $key in a ui.yml that is not YAML (history: $history)', async ({ key, history, text }) => {
    const ui = UiConfigFixture.create();
    if (history) {
      ui.store().apply(SIDE_BY_SIDE);
    }
    ui.writeUi(BROKEN_YAML);
    const before = ui.contents();
    const s = await LayoutScene.open(ui);
    const red = s.statusColor();

    await s.tui.press(key);

    expect(s.tui.statusRow()).toContain(text);
    expect(s.statusColor()).toBe(red);
    expect(ui.contents()).toEqual(before);
  });
});
