import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import type { LayoutNode, UiLayout } from '../../../tui/layout/layout-schema.js';

import { FactoryConfigError } from '../../../config/loader.js';
import { FactoryError } from '../../../engine/errors.js';
import { column, pane, row } from '../../../testing/layout-trees.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { UiConfigFixture } from '../../../testing/ui-config-fixture.js';
import { DEFAULT_LAYOUT } from '../../../tui/layout/default-layout.js';
import { layoutJsonSchema } from '../../../tui/layout/layout-json-schema.js';
import { buildProgram } from '../../program.js';

const LIST = pane('task-list');
const DETAIL = pane('task-detail');
const SIDE_BY_SIDE = dashboardOf(row(LIST, DETAIL));
const SWAPPED = dashboardOf(column(DETAIL, LIST));

function dashboardOf(dashboard: LayoutNode): UiLayout {
  return { ...DEFAULT_LAYOUT, dashboard };
}

/** Runs `fac layout` with no repo to open, so a command that opened the app would fail. */
async function run(ui: UiConfigFixture, ...args: string[]): Promise<{ out: string; err: string }> {
  const context = new RecordingCliContext(
    () => {
      throw new Error('fac layout opens no repo');
    },
    { userConfig: ui.paths }
  );

  await buildProgram(context).parseAsync(['layout', ...args], { from: 'user' });

  return { out: context.out.join('\n'), err: context.err.join('\n') };
}

/** Writes `content` to a file beside the config and applies it. */
async function apply(ui: UiConfigFixture, content: string): Promise<string> {
  const file = path.join(ui.root, 'layout-input');
  fs.writeFileSync(file, content);

  return (await run(ui, 'apply', '--file', file)).out;
}

async function shown(ui: UiConfigFixture): Promise<unknown> {
  return JSON.parse((await run(ui, 'show')).out);
}

describe('fac layout', () => {
  it('applies, undoes and resets without a repo or a TUI', async () => {
    const ui = UiConfigFixture.create();
    expect(await shown(ui)).toEqual(DEFAULT_LAYOUT);

    expect(await apply(ui, JSON.stringify(SIDE_BY_SIDE))).toBe(
      'Applied the layout. fac layout undo restores the one before.'
    );

    await apply(ui, JSON.stringify(SWAPPED));
    expect(await shown(ui)).toEqual(SWAPPED);

    expect((await run(ui, 'undo')).out).toBe('Restored the layout before.');
    expect(await shown(ui)).toEqual(SIDE_BY_SIDE);

    expect((await run(ui, 'reset')).out).toBe('Restored the default layout.');
    expect(await shown(ui)).toEqual(DEFAULT_LAYOUT);
    expect((await run(ui, 'reset')).out).toBe('The layout is already the default.');

    await run(ui, 'undo');
    expect(await shown(ui)).toEqual(SIDE_BY_SIDE);
    await run(ui, 'undo');
    expect(await shown(ui)).toEqual(DEFAULT_LAYOUT);

    await expect(run(ui, 'undo')).rejects.toThrow('No earlier layout. fac layout reset restores the default.');
  });

  it('prints a tree that can be applied', async () => {
    const ui = UiConfigFixture.create();
    await apply(ui, JSON.stringify(SIDE_BY_SIDE));
    const before = ui.contents();

    const { out } = await run(ui);

    expect(await apply(ui, out)).toBe('The layout is already like that.');
    expect(ui.contents()).toEqual(before);
  });

  it('shows the divider as it is on screen', async () => {
    const ui = UiConfigFixture.create();
    await apply(ui, JSON.stringify(SIDE_BY_SIDE));
    ui.preferences().save({ dashboardSplit: 0.3 });

    expect(await shown(ui)).toEqual(dashboardOf(row(LIST, DETAIL, { ratio: 0.3 })));
  });

  it('shows the last valid layout and every problem of an invalid one', async () => {
    const ui = UiConfigFixture.create();
    await apply(ui, JSON.stringify(SIDE_BY_SIDE));
    ui.writeUi(`layout: ${JSON.stringify(dashboardOf(row(LIST, { ...LIST, view: 'x' }, { ratio: 2 })))}\n`);

    const { out, err } = await run(ui, 'show');

    expect(JSON.parse(out)).toEqual(SIDE_BY_SIDE);
    expect(err).toContain(ui.uiFile);
    expect(err).toContain('dashboard.ratio: ');
    expect(err).toContain('dashboard.children.1.view: ');
    expect(err).toContain('Showing the last valid layout.');
  });

  it('prints the schema', async () => {
    const { out } = await run(UiConfigFixture.create(), 'schema');

    expect(JSON.parse(out)).toEqual(JSON.parse(JSON.stringify(layoutJsonSchema())));
  });
});

describe('fac layout apply', () => {
  it('lists each problem and changes nothing', async () => {
    const ui = UiConfigFixture.with('theme: mine\n');
    await apply(ui, JSON.stringify(SIDE_BY_SIDE));
    const before = ui.contents();
    const invalid = dashboardOf(row(LIST, { type: 'pane', widget: 'clock' } as never, { ratio: 2 }));

    const error: unknown = await apply(ui, JSON.stringify(invalid)).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(FactoryConfigError);
    expect((error as Error).message).toContain('Invalid layout');
    expect((error as Error).message).toContain('dashboard.ratio: ');
    expect((error as Error).message).toContain('dashboard.children.1.widget: ');
    expect(ui.contents()).toEqual(before);
  });

  it('reads YAML', async () => {
    const ui = UiConfigFixture.create();

    const yaml = [
      'dashboard: {type: split, direction: row, children: [{type: pane, widget: task-list}, {type: pane, widget: task-detail}]}',
      'taskView: {type: pane, widget: chat}',
    ].join('\n');

    expect(await apply(ui, yaml)).toBe('Applied the layout. fac layout undo restores the one before.');

    expect(await shown(ui)).toEqual({ dashboard: row(LIST, DETAIL), taskView: pane('chat') });
  });

  it('names a file that is not YAML', async () => {
    const ui = UiConfigFixture.create();

    await expect(apply(ui, 'dashboard: [')).rejects.toThrow(/layout-input: invalid YAML: /);

    expect(ui.contents()).toEqual({ ui: undefined, history: undefined });
  });

  it('needs --file', async () => {
    await expect(run(UiConfigFixture.create(), 'apply')).rejects.toThrow(FactoryError);
  });
});
