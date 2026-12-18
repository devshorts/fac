import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { PersonaInput } from '../../../testing/temp-repo.js';
import type { LayoutNode, UiLayout } from '../layout-schema.js';

import { FactoryError } from '../../../engine/errors.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { column, pane, row } from '../../../testing/layout-trees.js';
import { UiConfigFixture } from '../../../testing/ui-config-fixture.js';
import { withDashboardRatio } from '../dashboard-ratio.js';
import { DEFAULT_LAYOUT } from '../default-layout.js';
import { layoutJsonSchema } from '../layout-json-schema.js';
import { LayoutAgent, type LayoutAskOutcome, MAX_LAYOUT_TRIES } from './layout-agent.js';

const LIST = pane('task-list');
const DETAIL = pane('task-detail');
const SIDE_BY_SIDE = dashboardOf(row(LIST, DETAIL));
const LIST_BELOW = dashboardOf(column(DETAIL, LIST));
const INVALID = dashboardOf(row(LIST, { type: 'pane', widget: 'clock' } as never, { ratio: 2 }));

const ARRANGER: PersonaInput = {
  name: 'arranger',
  description: 'Changes the layout',
  permissions: 'none',
  prompt: 'Change the layout.',
};

function dashboardOf(dashboard: LayoutNode): UiLayout {
  return { ...DEFAULT_LAYOUT, dashboard };
}

function change(layout: unknown, summary = 'Moved the list.'): string {
  return JSON.stringify({ kind: 'change', summary, layout });
}

class AgentFixture {
  readonly h: DriverHarness;

  get requests() {
    return this.h.runner.runs.map(run => run.request);
  }

  /** The agent of the last ask, so that a test can stop it. */
  private asked: LayoutAgent | undefined;

  constructor(
    readonly ui = UiConfigFixture.create(),
    personas: PersonaInput[] = [ARRANGER]
  ) {
    const stages = [{ name: 'ship', description: 'Ship it', run: 'echo ship' }];
    this.h = DriverHarness.create({ workflow: { stages, layoutPersona: 'arranger' }, personas });

    onTestFinished(() => this.h.dispose());
  }

  /** Asks a new LayoutAgent, as another process would, and scripts one run per reply. */
  ask(request: string, ...replies: readonly string[]): Promise<LayoutAskOutcome> {
    this.h.runner.enqueue(...replies.map(text => ({ turns: [{ text }] })));

    this.asked = new LayoutAgent({ app: this.h.app, userConfig: this.ui.paths });

    return this.asked.ask(request);
  }

  message(run: number): string {
    return this.requests[run]?.firstMessage ?? '';
  }

  /** Whether an answered request was recorded. */
  recorded(): boolean {
    return fs.existsSync(path.join(this.ui.paths.layoutAgentDir, 'requests.json'));
  }

  async stop(): Promise<void> {
    await this.asked?.stop();
  }
}

describe('LayoutAgent.ask', () => {
  it('applies the tree the agent returns', async () => {
    const f = new AgentFixture();

    expect(await f.ask('Put the list below', change(LIST_BELOW))).toEqual({
      kind: 'changed',
      summary: 'Moved the list.',
    });

    expect(f.ui.source().current().layout).toEqual(LIST_BELOW);
  });

  it('gives the agent the request, the tree on screen, the default and the schema', async () => {
    const f = new AgentFixture();
    f.ui.store().apply(SIDE_BY_SIDE);
    f.ui.preferences().save({ dashboardSplit: 0.3 });

    await f.ask('Put the list below', change(LIST_BELOW));

    expect(f.message(0)).toContain('Put the list below');

    for (const part of [withDashboardRatio(SIDE_BY_SIDE, 0.3), DEFAULT_LAYOUT, layoutJsonSchema()]) {
      expect(f.message(0)).toContain(JSON.stringify(part, null, 2));
    }
  });

  it('runs without tools or extra folders', async () => {
    const f = new AgentFixture();

    await f.ask('Put the list below', change(LIST_BELOW));

    expect(f.requests).toMatchObject([{ permissions: 'none', addDirs: [], cwd: f.ui.paths.layoutAgentDir }]);
  });

  it('sends every issue back to the same session, then applies', async () => {
    const f = new AgentFixture();

    expect(await f.ask('Put the list below', change(INVALID), change(LIST_BELOW))).toMatchObject({ kind: 'changed' });

    expect(f.requests[1]?.resumeSessionId).toBe(f.h.runner.runs[0]?.sessionId);
    expect(f.message(1)).toContain('dashboard.ratio: ');
    expect(f.message(1)).toContain('dashboard.children.1.widget: ');
    expect(f.ui.source().current().layout).toEqual(LIST_BELOW);
  });

  it('gives up after 3 tries and writes nothing', async () => {
    const f = new AgentFixture();
    f.ui.store().apply(SIDE_BY_SIDE);
    const before = f.ui.contents();

    const outcome = await f.ask('Add a clock', change(INVALID), 'I moved it.', change(INVALID));

    expect(outcome).toMatchObject({ kind: 'rejected' });
    expect(outcome.kind === 'rejected' && outcome.issues.map(issue => issue.path)).toContain('dashboard.ratio');
    expect(f.message(2)).toContain('no JSON object');
    expect(f.requests).toHaveLength(MAX_LAYOUT_TRIES);
    expect(f.ui.contents()).toEqual(before);
  });

  it('builds on the result', async () => {
    const f = new AgentFixture();
    await f.ask('Put the list below', change(LIST_BELOW, 'Moved the list below the detail.'));

    await f.ask('Now put it on the left', change(SIDE_BY_SIDE));

    expect(f.message(1)).toContain(JSON.stringify(LIST_BELOW, null, 2));
    expect(f.message(1)).toContain('Put the list below');
    expect(f.message(1)).toContain('Moved the list below the detail.');
    expect(f.requests[1]?.resumeSessionId).toBeUndefined();
    expect(f.ui.source().current().layout).toEqual(SIDE_BY_SIDE);
  });

  it('changes nothing when the agent declines, and tells the next one', async () => {
    const f = new AgentFixture();
    f.ui.store().apply(SIDE_BY_SIDE);
    const before = f.ui.contents();
    const decline = { kind: 'decline', reason: 'No widget shows a clock.', taskTitle: 'Add a clock widget' };

    expect(await f.ask('Add a clock', JSON.stringify(decline))).toEqual({
      kind: 'declined',
      reason: 'No widget shows a clock.',
      taskTitle: 'Add a clock widget',
    });

    expect(f.ui.contents()).toEqual(before);

    await f.ask('Then swap them', change(LIST_BELOW));
    expect(f.message(1)).toContain('No widget shows a clock.');
  });

  it('writes nothing when the tree is already on screen', async () => {
    const f = new AgentFixture();
    f.ui.store().apply(SIDE_BY_SIDE);
    f.ui.preferences().save({ dashboardSplit: 0.3 });
    const before = f.ui.contents();

    const outcome = await f.ask('Side by side', change(dashboardOf(row(LIST, DETAIL, { ratio: 0.3 }))));

    expect(outcome).toMatchObject({ kind: 'unchanged' });
    expect(f.ui.contents()).toEqual(before);
  });

  it('saves the tree on screen when the saved layout is invalid', async () => {
    const f = new AgentFixture(UiConfigFixture.with('layout: {}\n'));

    expect(await f.ask('Keep it like this', change(DEFAULT_LAYOUT))).toMatchObject({ kind: 'changed' });

    expect(f.ui.source().current()).toEqual({ layout: DEFAULT_LAYOUT });
  });

  it('starts no agent for a blank request or without its persona', async () => {
    const f = new AgentFixture(UiConfigFixture.create(), []);

    await expect(f.ask(' ')).rejects.toThrow(FactoryError);
    await expect(f.ask('Put the list below')).rejects.toThrow('arranger.yaml is missing');

    expect(f.requests).toEqual([]);
  });

  it('changes nothing when the agent fails', async () => {
    const f = new AgentFixture();
    f.h.runner.enqueue({ turns: [{ text: change(LIST_BELOW) }], exitCode: 1 });

    await expect(f.ask('Put the list below')).rejects.toThrow('exited with code 1');

    expect(f.ui.contents()).toEqual({ ui: undefined, history: undefined });
  });
});

describe('LayoutAgent.stop', () => {
  it.each([
    { name: 'while the agent works', hook: 'during' },
    { name: 'just as the agent ends by itself', hook: 'after' },
  ] as const)('saves nothing $name', async ({ hook }) => {
    const f = new AgentFixture();
    const stop = () => void f.stop();
    const turn = { text: change(LIST_BELOW) };
    f.h.runner.enqueue(hook === 'during' ? { turns: [{ ...turn, during: stop }] } : { turns: [turn], after: stop });

    await expect(f.ask('Put the list below')).rejects.toThrow(FactoryError);

    expect(f.requests).toHaveLength(1);
    expect(f.ui.contents()).toEqual({ ui: undefined, history: undefined });
    expect(f.recorded()).toBe(false);
  });

  it('does nothing without a running request', async () => {
    const f = new AgentFixture();
    await f.ask('Put the list below', change(LIST_BELOW));

    await expect(f.stop()).resolves.toBeUndefined();

    expect(f.ui.source().current().layout).toEqual(LIST_BELOW);
  });
});
