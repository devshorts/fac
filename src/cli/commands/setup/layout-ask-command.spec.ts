import { describe, expect, it, onTestFinished } from 'vitest';

import type { UiLayout } from '../../../tui/layout/layout-schema.js';

import { FactoryConfigError } from '../../../config/loader.js';
import { FactoryError } from '../../../engine/errors.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { column, pane } from '../../../testing/layout-trees.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { UiConfigFixture } from '../../../testing/ui-config-fixture.js';
import { DEFAULT_LAYOUT } from '../../../tui/layout/default-layout.js';
import { buildProgram } from '../../program.js';

const LIST_BELOW: UiLayout = { ...DEFAULT_LAYOUT, dashboard: column(pane('task-detail'), pane('task-list')) };
const NOTICE = 'Asking the agent for a new layout...';

class AskFixture {
  readonly ui = UiConfigFixture.create();
  get err(): string {
    return this.context.err.join('\n');
  }

  get out(): string {
    return this.context.out.join('\n');
  }

  /** The first message of the first run. */
  get prompt(): string {
    return this.h.runner.runs[0]?.request.firstMessage ?? '';
  }

  private readonly h = DriverHarness.create({
    workflow: { stages: [{ name: 'ship', description: 'Ship it', run: 'echo ship' }] },
    personas: [{ name: 'layout-editor', description: 'Edits', permissions: 'none', prompt: 'Change the layout.' }],
  });

  private readonly context = new RecordingCliContext(this.h.app, { userConfig: this.ui.paths });

  constructor() {
    onTestFinished(() => this.h.dispose());
  }

  /** The error of a command that fails. */
  async failure(...args: string[]): Promise<unknown> {
    return this.run(...args).then(
      () => undefined,
      (error: unknown) => error
    );
  }

  replies(...replies: readonly object[]): this {
    this.h.runner.enqueue(...replies.map(reply => ({ turns: [{ text: JSON.stringify(reply) }] })));

    return this;
  }

  async run(...args: string[]): Promise<void> {
    await buildProgram(this.context).parseAsync(['layout', ...args], { from: 'user' });
  }
}

describe('fac layout ask', () => {
  it('applies the tree the agent returns', async () => {
    const f = new AskFixture().replies({ kind: 'change', summary: 'Moved the list.', layout: LIST_BELOW });

    await f.run('ask', 'put', 'the', 'list', 'below');

    expect(f.prompt).toContain('put the list below');
    expect(f.err).toBe(NOTICE);
    expect(f.out).toBe('Moved the list.\nfac layout undo restores the layout before.');
    expect(f.ui.readUi()).toEqual({ layout: LIST_BELOW });

    await f.run('undo');
    expect(f.ui.source().current().layout).toEqual(DEFAULT_LAYOUT);
  });

  it('says when the layout is already like that', async () => {
    const f = new AskFixture().replies({ kind: 'change', summary: 'Nothing to do.', layout: DEFAULT_LAYOUT });

    await f.run('ask', 'use the default');

    expect(f.out).toBe('The layout is already like that.');
  });

  it('fails with the reason and the command that files a task for a missing widget', async () => {
    const f = new AskFixture().replies({
      kind: 'decline',
      reason: 'No widget shows a clock.',
      taskTitle: "Add the team's clock",
    });

    expect(await f.failure('ask', 'add a clock')).toEqual(
      new FactoryError(
        "No widget shows a clock. Nothing changed.\nTo file a task for it: fac new 'Add the team'\\''s clock'"
      )
    );

    expect(f.out).toBe('');
    expect(f.ui.contents()).toEqual({ ui: undefined, history: undefined });
  });

  it('names no task when the agent gives none', async () => {
    const f = new AskFixture().replies({ kind: 'decline', reason: 'A layout has no colors.' });

    expect(await f.failure('ask', 'make it blue')).toEqual(
      new FactoryError('A layout has no colors. Nothing changed.')
    );
  });

  it('lists each problem of the last try and changes nothing', async () => {
    const invalid = { kind: 'change', summary: 'Moved it.', layout: { ...LIST_BELOW, dashboard: pane('chat') } };
    const f = new AskFixture().replies(invalid, invalid, invalid);

    const error = await f.failure('ask', 'show only the chat');

    expect(error).toBeInstanceOf(FactoryConfigError);
    expect((error as Error).message).toContain('Invalid layout');
    expect((error as Error).message).toContain('dashboard.widget: ');
    expect((error as Error).message).toContain('dashboard needs the widget "task-list"');
    expect(f.ui.contents()).toEqual({ ui: undefined, history: undefined });
  });
});
