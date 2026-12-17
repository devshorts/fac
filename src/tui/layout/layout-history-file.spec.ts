import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { CountingIdEnv } from '../../testing/counting-id-env.js';
import { pane, row } from '../../testing/layout-trees.js';
import { UiConfigFixture } from '../../testing/ui-config-fixture.js';
import { DEFAULT_LAYOUT } from './default-layout.js';
import { LayoutHistoryFile, MAX_SNAPSHOTS } from './layout-history-file.js';

const LAYOUT = { ...DEFAULT_LAYOUT, dashboard: row(pane('task-list'), pane('task-detail')) };

describe('LayoutHistoryFile', () => {
  it('loads what it saved, newest first, and keeps the newest', () => {
    const { historyFile } = UiConfigFixture.create();
    const history = new LayoutHistoryFile(historyFile, new CountingIdEnv());
    const newest = { layout: LAYOUT, dashboardSplit: 0.4 };

    history.save([newest, ...Array.from({ length: MAX_SNAPSHOTS }, () => ({}))]);

    expect(history.snapshots()).toHaveLength(MAX_SNAPSHOTS);
    expect(history.snapshots()[0]).toEqual(newest);
    expect(history.text()).toBe(fs.readFileSync(historyFile, 'utf8'));
  });

  it('reads a missing file as empty', () => {
    const history = new LayoutHistoryFile(UiConfigFixture.create().historyFile, new CountingIdEnv());

    expect(history.text()).toBe('');
    expect(history.snapshots()).toEqual([]);
  });

  it.each(['{"snapshots": [', '[]', '{"snapshots": 1}'])('reads %s as empty', json => {
    const ui = UiConfigFixture.create();
    ui.writeHistory(json);

    expect(new LayoutHistoryFile(ui.historyFile, new CountingIdEnv()).snapshots()).toEqual([]);
  });

  it('leaves out entries that are no longer valid', () => {
    const ui = UiConfigFixture.create();
    const gone = { ...LAYOUT, dashboard: { type: 'pane', widget: 'removed-widget' } };
    ui.writeHistory(JSON.stringify({ snapshots: [{ layout: gone }, { dashboardSplit: 2 }, { layout: LAYOUT }, {}] }));

    expect(new LayoutHistoryFile(ui.historyFile, new CountingIdEnv()).snapshots()).toEqual([{ layout: LAYOUT }, {}]);
  });
});
