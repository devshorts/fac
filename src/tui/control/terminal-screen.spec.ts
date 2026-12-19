import xterm from '@xterm/headless';
import stringWidth from 'string-width';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { PtySize } from '../../process/pty-launcher.js';

import { readScreen, type TerminalScreen } from './terminal-screen.js';

const { Terminal } = xterm;
const SIZE: PtySize = { columns: 20, rows: 4 };

class ScreenHarness {
  private readonly terminal = new Terminal({ cols: SIZE.columns, rows: SIZE.rows, allowProposedApi: true });

  constructor() {
    onTestFinished(() => {
      this.terminal.dispose();
    });
  }

  screen(cursorVisible = true): TerminalScreen {
    return readScreen(this.terminal.buffer.active, SIZE, cursorVisible);
  }

  write(data: string): Promise<void> {
    return new Promise(resolve => {
      this.terminal.write(data, resolve);
    });
  }
}

function lineText(screen: TerminalScreen, y: number): string {
  return (screen.lines[y] ?? []).map(run => run.text).join('');
}

describe('readScreen', () => {
  it('maps palette and RGB colours', async () => {
    const harness = new ScreenHarness();

    await harness.write('\x1b[31mred\x1b[0m \x1b[38;2;1;2;3mrgb');

    const runs = harness.screen().lines[0] ?? [];
    expect(runs.find(run => run.text === 'red')).toMatchObject({ fg: 'ansi256(1)', bg: undefined });
    expect(runs.find(run => run.text.startsWith('rgb'))).toMatchObject({ fg: '#010203' });
    expect(runs.find(run => run.text === ' ')).toMatchObject({ fg: undefined, bold: false });
  });

  it('maps text attributes', async () => {
    const harness = new ScreenHarness();

    await harness.write('\x1b[1;2;3;4;7;9mx');

    expect(harness.screen().lines[0]?.[0]).toMatchObject({
      text: 'x',
      bold: true,
      dim: true,
      italic: true,
      underline: true,
      inverse: true,
      strikethrough: true,
    });
  });

  it('reports the cursor position', async () => {
    const harness = new ScreenHarness();

    await harness.write('\x1b[3;5H');

    expect(harness.screen().cursor).toEqual({ x: 4, y: 2, visible: true });
  });

  it('shows the main screen again after the alternate screen', async () => {
    const harness = new ScreenHarness();
    await harness.write('main');

    await harness.write('\x1b[?1049h\x1b[Halt');
    const alternate = harness.screen();
    await harness.write('\x1b[?1049l');

    expect(lineText(alternate, 0)).toMatch(/^alt/);
    expect(lineText(harness.screen(), 0)).toMatch(/^main/);
  });

  it('emits a wide character once', async () => {
    const harness = new ScreenHarness();

    await harness.write('\u6f22x');

    const line = lineText(harness.screen(), 0);
    expect(line.startsWith('\u6f22x')).toBe(true);
    expect(line).toHaveLength(SIZE.columns - 1);
  });

  it('keeps a wide character in the last column within the row', async () => {
    const harness = new ScreenHarness();

    await harness.write(`${'a'.repeat(SIZE.columns - 1)}\u6f22`);

    const cells = (harness.screen().lines[0] ?? []).reduce((sum, run) => sum + stringWidth(run.text), 0);
    expect(cells).toBeLessThanOrEqual(SIZE.columns);
  });

  it('keeps blank cells between styled words and fills every row', async () => {
    const harness = new ScreenHarness();

    await harness.write('\x1b[32mab\x1b[0m  \x1b[33mcd\x1b[0m');

    const screen = harness.screen();
    expect(lineText(screen, 0).startsWith('ab  cd')).toBe(true);
    expect(screen.lines).toHaveLength(SIZE.rows);
    expect(screen.lines.map((_, y) => lineText(screen, y).length)).toEqual(Array(SIZE.rows).fill(SIZE.columns));
  });

  it('passes cursor visibility through', async () => {
    const harness = new ScreenHarness();
    await harness.write('x');

    const screen = harness.screen(false);

    expect(screen.cursor).toEqual({ x: 1, y: 0, visible: false });
  });
});
