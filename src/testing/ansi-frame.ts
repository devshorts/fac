export interface CellStyle {
  /** Lowercase '#rrggbb' from 38;2;r;g;b, or an ANSI name as chalk spells it ('cyan', 'blackBright'). */
  readonly fg: string | undefined;
  /** Like fg, from 48;2;r;g;b or an ANSI background code. */
  readonly bg: string | undefined;
  readonly bold: boolean;
  /** SGR 2, faint. */
  readonly dim: boolean;
  readonly inverse: boolean;
  readonly underline: boolean;
  /** URL of the open OSC 8 hyperlink at this cell. */
  readonly link: string | undefined;
}

const PLAIN: CellStyle = {
  fg: undefined,
  bg: undefined,
  bold: false,
  dim: false,
  inverse: false,
  underline: false,
  link: undefined,
};

/** In SGR order: 30-37 and 40-47; the bright ones are 90-97 and 100-107. */
const ANSI_COLORS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const;
const ESC = '\u001B';
const BEL = '\u0007';
const CSI = new RegExp(String.raw`^${ESC}\[([0-9;:?]*)([@-~])`);
const OSC = new RegExp(String.raw`^${ESC}\]([^${BEL}${ESC}]*)(?:${BEL}|${ESC}\\)`);
const OSC8 = /^8;[^;]*;(.*)$/;

function hex(channels: readonly string[]): string {
  return `#${channels.map(channel => Number(channel).toString(16).padStart(2, '0')).join('')}`;
}

/** Applies one SGR parameter list (`1;38;2;r;g;b`) to a style. */
function applySgr(style: CellStyle, parameters: string): CellStyle {
  const codes = parameters === '' ? ['0'] : parameters.split(';');
  let next = style;

  for (let index = 0; index < codes.length; index += 1) {
    const code = codes[index];
    if (code === '38' || code === '48') {
      const isTruecolor = codes[index + 1] === '2';
      const color = isTruecolor ? hex(codes.slice(index + 2, index + 5)) : undefined;
      next = code === '38' ? { ...next, fg: color } : { ...next, bg: color };
      index += isTruecolor ? 4 : 2;
      continue;
    }
    next = applySimpleCode(next, code ?? '');
  }

  return next;
}

/** The part of a style an ANSI color code sets; undefined for any other code. */
function ansiColor(code: string): Partial<CellStyle> | undefined {
  const value = Number(code);
  const name = ANSI_COLORS[value % 10];
  if (name === undefined) {
    return undefined;
  }

  switch (Math.floor(value / 10)) {
    case 3:
      return { fg: name };
    case 4:
      return { bg: name };
    case 9:
      return { fg: `${name}Bright` };
    case 10:
      return { bg: `${name}Bright` };
    default:
      return undefined;
  }
}

function applySimpleCode(style: CellStyle, code: string): CellStyle {
  switch (code) {
    case '0':
    case '':
      return { ...PLAIN, link: style.link };
    case '1':
      return { ...style, bold: true };
    case '2':
      return { ...style, dim: true };
    case '22':
      return { ...style, bold: false, dim: false };
    case '4':
      return { ...style, underline: true };
    case '24':
      return { ...style, underline: false };
    case '7':
      return { ...style, inverse: true };
    case '27':
      return { ...style, inverse: false };
    case '39':
      return { ...style, fg: undefined };
    case '49':
      return { ...style, bg: undefined };
    default:
      return { ...style, ...ansiColor(code) };
  }
}

/** Parses an Ink frame with SGR codes and OSC 8 hyperlinks into plain rows and styled cells. */
export class AnsiFrame {
  private constructor(
    readonly rows: readonly string[],
    /** Every SGR parameter in the frame, those inside a 38 or 48 color included. */
    readonly sgrCodes: ReadonlySet<string>,
    private readonly styles: readonly (readonly CellStyle[])[]
  ) {}

  /** Consumes SGR (`ESC [ ... m`) and OSC 8 (`ESC ] 8 ; ; url BEL|ST`) sequences; neither takes a cell. */
  static parse(raw: string): AnsiFrame {
    const rows: string[] = [''];
    const styles: CellStyle[][] = [[]];
    const sgrCodes = new Set<string>();
    let style = PLAIN;
    let index = 0;
    while (index < raw.length) {
      const rest = raw.slice(index);
      const csi = CSI.exec(rest);
      const osc = csi === null ? OSC.exec(rest) : null;
      if (csi !== null) {
        if (csi[2] === 'm') {
          const parameters = csi[1] ?? '';
          parameters.split(';').forEach(code => sgrCodes.add(code));
          style = applySgr(style, parameters);
        }
        index += csi[0].length;
      } else if (osc !== null) {
        const link = OSC8.exec(osc[1] ?? '');
        if (link !== null) {
          style = { ...style, link: link[1] === '' ? undefined : link[1] };
        }
        index += osc[0].length;
      } else {
        const char = raw[index] ?? '';
        if (char === '\n') {
          rows.push('');
          styles.push([]);
        } else {
          rows[rows.length - 1] = `${rows.at(-1) ?? ''}${char}`;
          styles.at(-1)?.push(style);
        }
        index += 1;
      }
    }

    return new AnsiFrame(rows, sgrCodes, styles);
  }

  /** The style of every cell, row by row. */
  cellStyles(): readonly CellStyle[] {
    return this.styles.flat();
  }

  /** Row index of the first row containing `text`, or -1. */
  rowOf(text: string): number {
    return this.rows.findIndex(row => row.includes(text));
  }

  styleAt(row: number, column: number): CellStyle {
    return this.styles[row]?.[column] ?? PLAIN;
  }

  /** Style of the first character of the first occurrence of `text`. */
  styleOf(text: string): CellStyle | undefined {
    const row = this.rowOf(text);

    return row < 0 ? undefined : this.styleAt(row, this.rows[row]?.indexOf(text) ?? 0);
  }
}
