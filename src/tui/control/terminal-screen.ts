import type { IBuffer, IBufferCell } from '@xterm/headless';

import type { PtySize } from '../../process/pty-launcher.js';

/** '#rrggbb' for RGB, 'ansi256(n)' for palette 0-255, undefined for the terminal default; Ink <Text> accepts both. */
export type CellColor = string | undefined;

export interface CellStyle {
  readonly fg: CellColor;
  readonly bg: CellColor;
  readonly bold: boolean;
  readonly dim: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly inverse: boolean;
  readonly strikethrough: boolean;
}

/** Adjacent cells of equal style; a wide character appears once. */
export interface TerminalRun extends CellStyle {
  readonly text: string;
}

export interface TerminalScreen {
  readonly columns: number;
  readonly rows: number;
  /** Exactly `rows` entries. */
  readonly lines: readonly (readonly TerminalRun[])[];
  /** 0-based and relative to the viewport. */
  readonly cursor: { readonly x: number; readonly y: number; readonly visible: boolean };
}

const DEFAULT_STYLE: CellStyle = {
  fg: undefined,
  bg: undefined,
  bold: false,
  dim: false,
  italic: false,
  underline: false,
  inverse: false,
  strikethrough: false,
};

/** xterm has no styled-span view of its buffer, and its serialize addon emits cursor moves Ink cannot place. */
export function readScreen(buffer: IBuffer, size: PtySize, cursorVisible: boolean): TerminalScreen {
  const cell = buffer.getNullCell();
  const lines = Array.from({ length: size.rows }, (_, y) => readLine(buffer, { y: buffer.viewportY + y, size, cell }));

  return {
    columns: size.columns,
    rows: size.rows,
    lines,
    cursor: { x: buffer.cursorX, y: buffer.baseY + buffer.cursorY - buffer.viewportY, visible: cursorVisible },
  };
}

interface LineRead {
  readonly y: number;
  readonly size: PtySize;
  /** Reused for every cell, as xterm recommends. */
  readonly cell: IBufferCell;
}

function readLine(buffer: IBuffer, { y, size, cell }: LineRead): TerminalRun[] {
  const line = buffer.getLine(y);

  if (line === undefined) {
    return [{ ...DEFAULT_STYLE, text: ' '.repeat(size.columns) }];
  }
  const runs: TerminalRun[] = [];
  let used = 0;

  for (let x = 0; x < size.columns; x += 1) {
    const current = line.getCell(x, cell);
    const width = current?.getWidth() ?? 1;

    if (width === 0) {
      continue;
    }
    if (current === undefined || used + width > size.columns) {
      appendCell(runs, { style: DEFAULT_STYLE, text: ' '.repeat(size.columns - used) });
      break;
    }
    appendCell(runs, { style: styleOf(current), text: current.getChars() || ' ' });
    used += width;
  }

  return runs;
}

function appendCell(runs: TerminalRun[], { style, text }: { style: CellStyle; text: string }): void {
  const last = runs.at(-1);

  if (last !== undefined && sameStyle(last, style)) {
    runs[runs.length - 1] = { ...last, text: last.text + text };
  } else {
    runs.push({ ...style, text });
  }
}

function sameStyle(a: CellStyle, b: CellStyle): boolean {
  return (Object.keys(DEFAULT_STYLE) as (keyof CellStyle)[]).every(key => a[key] === b[key]);
}

function styleOf(cell: IBufferCell): CellStyle {
  return {
    fg: colorOf({ value: cell.getFgColor(), rgb: cell.isFgRGB(), palette: cell.isFgPalette() }),
    bg: colorOf({ value: cell.getBgColor(), rgb: cell.isBgRGB(), palette: cell.isBgPalette() }),
    bold: cell.isBold() !== 0,
    dim: cell.isDim() !== 0,
    italic: cell.isItalic() !== 0,
    underline: cell.isUnderline() !== 0,
    inverse: cell.isInverse() !== 0,
    strikethrough: cell.isStrikethrough() !== 0,
  };
}

function colorOf({ value, rgb, palette }: { value: number; rgb: boolean; palette: boolean }): CellColor {
  if (rgb) {
    return `#${value.toString(16).padStart(6, '0')}`;
  }

  return palette ? `ansi256(${value})` : undefined;
}
