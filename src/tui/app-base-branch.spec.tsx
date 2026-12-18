import { describe, expect, it, onTestFinished } from 'vitest';

import type { BaseBranchFailure } from '../engine/engine-contracts.js';
import type { TerminalSize } from './screen-layout.js';

import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';

const LEAD = 'main fails its checks.';
const RUN_URL = 'https://github.com/acme/app/actions/runs/1';

const FAILURE: BaseBranchFailure = {
  branch: 'main',
  run: { workflow: 'ci', commit: '1a2b3c4d5e6f', url: RUN_URL },
  lastMerged: { kind: 'task', taskId: 'T-073', title: 'Focus each panel' },
};

const TASKS = [taskView('T-001', { status: 'running' }), taskView('T-002', { status: 'running' })];
const SPLIT: TerminalSize = { columns: 140, rows: 40 };

/** A started dashboard whose base branch reads as `failure`. */
async function dashboard(
  failure: BaseBranchFailure | undefined,
  options: { size?: TerminalSize; baseChecksPollMs?: number } = {}
): Promise<TuiHarness> {
  const { size = SPLIT, baseChecksPollMs } = options;
  const h = TuiHarness.create(TASKS, { size, appProps: { baseChecksPollMs } });

  onTestFinished(() => {
    h.dispose();
  });

  h.app.baseBranchFailure.mockResolvedValue(failure);
  await h.start();

  return h;
}

/** The row above the status line. */
function warningRow(h: TuiHarness): string {
  return h.frame().split('\n').at(-3) ?? '';
}

/** The frame rows where a card's top and bottom borders start. */
function cardRows(h: TuiHarness): { readonly tops: number[]; readonly bottoms: number[] } {
  const lines = h.frame().split('\n');

  const rowsStarting = (corner: string): number[] =>
    lines.flatMap((line, index) => (line.startsWith(corner) ? [index] : []));

  return { tops: rowsStarting('╭'), bottoms: rowsStarting('╰') };
}

describe('a base branch that fails its checks', () => {
  it('shows one red row above the status row that links to the failed run', async () => {
    const h = await dashboard(FAILURE);

    expect(warningRow(h)).toContain(
      `${LEAD} Merged last (may not be the cause): T-073 Focus each panel. Failed run: ci on 1a2b3c4.`
    );

    expect(h.styledFrame().styleOf(LEAD)).toMatchObject({ fg: PALETTE.red, underline: true, link: RUN_URL });

    expect(h.styledFrame().styleOf('Merged last')).toMatchObject({
      fg: PALETTE.red,
      underline: false,
      link: undefined,
    });

    expect(h.frame().split('\n')).toHaveLength(SPLIT.rows);
  });

  it('cuts the row to the terminal and keeps the task id', async () => {
    const h = await dashboard(FAILURE, { size: { columns: 80, rows: 24 } });

    const row = warningRow(h).trimEnd();

    expect(row).toHaveLength(80);
    expect(row).toMatch(/\(may not be the cause\): T-073 .*\.\.\.$/);
    expect(h.frame().split('\n')).toHaveLength(24);
  });

  it('takes its row from the detail pane at 80x24 and leaves the list as tall', async () => {
    const size = { columns: 80, rows: 24 };
    const passing = cardRows(await dashboard(undefined, { size }));
    const failingHarness = await dashboard(FAILURE, { size });
    const failing = cardRows(failingHarness);

    expect(passing.tops).toHaveLength(2);
    expect(failing.tops).toEqual(passing.tops);
    expect(failing.bottoms[0]).toBe(passing.bottoms[0]);
    expect(failing.bottoms[1]).toBe((passing.bottoms[1] ?? 0) - 1);
    expect(failingHarness.frame()).toContain(LEAD);
  });

  it.each([
    { name: 'passes', failure: undefined },
    { name: 'fails', failure: FAILURE },
  ])('shows only the list below 24 rows while the base branch $name', async ({ failure }) => {
    const h = await dashboard(failure, { size: { columns: 80, rows: 23 } });

    expect(cardRows(h).tops).toHaveLength(1);
    expect(h.frame().split('\n')).toHaveLength(23);
  });

  it('takes no row while the base branch passes', async () => {
    const h = await dashboard(undefined);

    expect(h.frame()).not.toContain(LEAD);
    expect(warningRow(h)).toMatch(/^Web dashboard: /);
  });

  it('goes away once a later read finds no failure', async () => {
    const h = await dashboard(FAILURE, { baseChecksPollMs: 50 });
    expect(h.frame()).toContain(LEAD);

    h.app.baseBranchFailure.mockResolvedValue(undefined);
    await h.waitFor(frame => !frame.includes(LEAD));

    expect(warningRow(h)).toMatch(/^Web dashboard: /);
  });

  it('hides in the task view and the help', async () => {
    const h = await dashboard(FAILURE);

    await h.press('?');
    expect(h.frame()).not.toContain(LEAD);
    await h.press(KEYS.esc, KEYS.enter);

    expect(h.activeTab()).toBe('Overview');
    expect(h.frame()).not.toContain(LEAD);
  });

  it('leaves the task rows where a click finds them', async () => {
    const h = await dashboard(FAILURE);

    await h.click(h.cellOf('T-002'));

    expect(h.selectedTaskId()).toBe('T-002');
  });

  it('shows nothing when the read fails', async () => {
    const h = TuiHarness.create(TASKS, { size: SPLIT });

    onTestFinished(() => {
      h.dispose();
    });

    h.app.baseBranchFailure.mockRejectedValue(new Error('state.yaml is gone'));

    await h.start();

    expect(h.frame()).not.toContain(LEAD);
    expect(h.frame()).not.toContain('state.yaml is gone');
  });
});
