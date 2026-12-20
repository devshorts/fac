import { describe, expect, it } from 'vitest';

import { GateFixture } from '../testing/gate-fixture.js';
import { GateScreen } from '../testing/gate-screen.js';
import { KEYS } from '../testing/tui-harness.js';

const CANVAS = 'https://claude.ai/artifact/x';
const WEB_URL = 'http://127.0.0.1:4100/';

/** The panel rows that start with `label`, without their URLs. */
function linkRows(screen: GateScreen, label: string): string[] {
  return screen.detailRows().filter(row => row.startsWith(label));
}

function openedNames(screen: GateScreen): string[] {
  return screen.h.opened.map(url => url.replace(/^file:.*\/T-001\//, ''));
}

describe('the boards of a gate on the dashboard', () => {
  it('links every board until the canvas is published', async () => {
    const screen = await GateScreen.open(GateFixture.boardsGate('plan'));

    expect(linkRows(screen, 'Board ').map(row => row.split('  ')[0])).toEqual([
      'Board direction-dense',
      'Board direction-airy',
      'Board states',
    ]);

    expect(screen.h.rawFrame()).toMatch(/\]8;;file:\/\/[^ ]*\/T-001\/design\/direction-dense\.dc\.html/);
  });

  it('links only the canvas once it is published', async () => {
    const screen = await GateScreen.open(GateFixture.boardsGate('plan', CANVAS));

    expect(linkRows(screen, 'Design canvas')).toEqual([`Design canvas  ${CANVAS}`]);
    expect(linkRows(screen, 'Board ')).toEqual([]);
  });

  it('opens the canvas with w', async () => {
    const screen = await GateScreen.open(GateFixture.boardsGate('plan', CANVAS));

    await screen.h.press('w');

    expect(screen.h.opened).toEqual([CANVAS]);
    expect(screen.h.statusRow()).toContain('Opened the design canvas.');
  });

  it('opens the first board from the list and the highlighted one from the questions', async () => {
    const screen = await GateScreen.open(GateFixture.boardsGate('plan'));

    await screen.h.press('w', KEYS.right, KEYS.down);
    expect(screen.highlighted()).toBe('Airy');
    await screen.h.press('w');

    expect(openedNames(screen)).toEqual(['design/direction-dense.dc.html', 'design/direction-airy.dc.html']);
    expect(screen.h.statusRow()).toContain('Opened direction-airy.');
  });

  it('opens the board highlighted in the same read', async () => {
    const screen = await GateScreen.open(GateFixture.boardsGate('plan'));
    await screen.h.press(KEYS.right);

    await screen.h.press(`${KEYS.down}w`);

    expect(openedNames(screen)).toEqual(['design/direction-airy.dc.html']);
  });

  it('opens the boards from the task view', async () => {
    const screen = await GateScreen.open(GateFixture.boardsGate('plan'));

    await screen.h.press(KEYS.enter, 'w');

    expect(openedNames(screen)).toEqual(['design/direction-dense.dc.html']);
  });

  it("lists the boards in the task view's Links card", async () => {
    const screen = await GateScreen.open(GateFixture.boardsGate('plan'));

    await screen.h.press(KEYS.enter, 'l');

    expect(screen.h.activeTab()).toBe('Overview');
    expect(screen.h.frame()).toContain('Board direction-dense');
    expect(screen.h.frame()).toContain('Board states');
  });

  it("leaves the boards out of the task view's Links card once the gate is approved", async () => {
    const screen = await GateScreen.open(GateFixture.boardsGate('plan'), { task: { status: 'running' } });

    await screen.h.press(KEYS.enter);

    expect(screen.h.activeTab()).toBe('Overview');
    expect(screen.h.frame()).toContain('branch  factory/T-001');
    expect(screen.h.frame()).not.toContain('Board ');
  });

  it('uses the live web server', async () => {
    const screen = await GateScreen.open(GateFixture.boardsGate('plan'), {
      appProps: { dashboardUrl: () => WEB_URL },
    });

    await screen.h.press('w');

    expect(screen.h.opened).toEqual([`${WEB_URL}tasks/T-001/boards/direction-dense`]);
  });

  it('says so when there are no boards', async () => {
    const screen = await GateScreen.open(GateFixture.validGate('plan'));

    await screen.h.press(KEYS.right);
    await screen.h.press('w');

    expect(screen.h.opened).toEqual([]);
    expect(screen.h.statusRow()).toContain('T-001 has no boards at a gate.');
  });

  it('shows why the boards were not published', async () => {
    const note = 'Approve or reply. Boards not published: no login';

    const screen = await GateScreen.open(GateFixture.boardsGate('plan'), {
      task: { note, beforeGateFailed: true },
    });

    expect(screen.detailRows()).toContain(note);
  });
});
