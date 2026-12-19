import { describe, expect, it, onTestFinished } from 'vitest';

import type { ControlCommand } from './control-session.js';

import { NodePtyLauncher } from '../../process/node-pty-launcher.js';
import { FakeControlCli } from '../../testing/fake-control-cli.js';
import { taskView } from '../../testing/fake-factory-app.js';
import { KEYS, sgrReport, TuiHarness } from '../../testing/tui-harness.js';
import { DEFAULT_KEY_BINDINGS } from '../key-binding-set.js';
import { TAB_BAR_ROWS } from './control-pane.js';
import { ControlSession } from './control-session.js';
import { TuiTabs } from './tui-tabs.js';

const SWITCH = '\u001C';
const CTRL_C = '\u0003';
const SIZE = { columns: 100, rows: 40 };

/** TuiTabs around the harness App, over a FakeControlCli session that the test owns. */
class TabsHarness {
  readonly session: ControlSession;
  readonly tui: TuiHarness;

  get pid(): number {
    const { state } = this.session;
    if (state.kind !== 'running') {
      throw new Error(`session is ${state.kind}`);
    }

    return state.pid;
  }

  constructor(command: ControlCommand) {
    this.session = ControlSession.start({
      launcher: new NodePtyLauncher({ killGraceMs: 500 }),
      command,
      size: { columns: SIZE.columns, rows: SIZE.rows - TAB_BAR_ROWS },
    });

    this.tui = TuiHarness.create([taskView('T-001', { status: 'paused' }), taskView('T-002', { status: 'paused' })], {
      size: SIZE,
      appProps: { reservedRows: TAB_BAR_ROWS },
      wrap: app => (
        <TuiTabs session={this.session} keyBindings={DEFAULT_KEY_BINDINGS}>
          {app}
        </TuiTabs>
      ),
    });

    onTestFinished(async () => {
      this.tui.dispose();
      await this.session.dispose();
    });
  }

  gotCount(): number {
    return this.tui.frame().split('got:').length - 1;
  }

  async waitForText(text: string): Promise<void> {
    await this.tui.waitFor(frame => frame.includes(text));
  }
}

function fakeCliCommand(): ControlCommand {
  const cli = FakeControlCli.create();

  onTestFinished(() => {
    cli.remove();
  });

  return cli.command;
}

describe('TuiTabs', () => {
  it('drives the control session from its tab and keeps the task list across switches', async () => {
    const tabs = new TabsHarness(fakeCliCommand());
    const { tui } = tabs;
    await tui.start();
    const pid = tabs.pid;

    expect(tui.frame()).toContain('T-001');
    expect(tui.footerRow()).toContain('tasks | control');
    expect(tui.footerRow()).toContain('ctrl+\\ control');
    await tui.press(KEYS.down);
    const selected = tui.selectedTaskId();

    await tui.press(SWITCH);
    await tabs.waitForText(`ready:${SIZE.columns}x${SIZE.rows - TAB_BAR_ROWS}`);
    expect(tui.frame()).not.toContain('T-001');
    expect(tui.footerRow()).toContain('ctrl+\\ tasks');

    await tui.press('x');
    await tabs.waitForText('got:"x"');
    await tui.press(KEYS.enter);
    await tabs.waitForText('got:"\\r"');
    await tui.press(CTRL_C);
    await tabs.waitForText('got:"\\u0003"');
    await tui.press('\u001B[200~y\u001B[201~');
    await tabs.waitForText('got:"\\u001b[200~y\\u001b[201~"');

    const before = tabs.gotCount();
    await tui.press(sgrReport(0, { x: 3, y: 3 }, 'M'), 'z');
    await tabs.waitForText('got:"z"');
    expect(tabs.gotCount()).toBe(before + 1);

    await tui.resize({ columns: 90, rows: 30 });
    await tabs.waitForText(`size:90x${30 - TAB_BAR_ROWS}`);
    expect(tabs.pid).toBe(pid);

    const shown = tabs.gotCount();
    await tui.press(SWITCH);
    await tui.waitFor(frame => frame.includes('T-001'));
    expect(tui.selectedTaskId()).toBe(selected);
    await tui.press(KEYS.up, KEYS.down);
    await tui.press(SWITCH);
    await tabs.waitForText('got:"z"');
    expect(tabs.gotCount()).toBe(shown);
    expect(tabs.pid).toBe(pid);

    await tui.press('q');
    await tabs.waitForText('session ended (exit 3)');
    expect(tui.footerRow()).toContain('enter restart');

    await tui.press(KEYS.enter);
    await tabs.waitForText(`ready:90x${30 - TAB_BAR_ROWS}`);
    const restarted = tabs.pid;
    expect(restarted).not.toBe(pid);

    await tabs.session.dispose();
    expect(() => process.kill(restarted, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  });

  it('quits on ctrl+c from the tasks tab', async () => {
    const tabs = new TabsHarness(fakeCliCommand());
    const { tui } = tabs;
    await tui.start();

    await tui.press(CTRL_C);
    const frames = tui.frameCount();
    await tui.press(KEYS.down, SWITCH);

    expect(tui.frameCount()).toBe(frames);
  });

  it('says why the session could not start', async () => {
    const command = fakeCliCommand();
    const tabs = new TabsHarness({ ...command, command: 'fac-no-such-control-program' });
    const { tui } = tabs;
    await tui.start();

    await tui.press(SWITCH);

    await tabs.waitForText('could not start:');
    expect(tui.footerRow()).toContain('enter restart');
  });
});
