export interface CellStyle {
  /** Lowercase '#rrggbb' from 38;2;r;g;b. */
  readonly fg: string | undefined;
  /** From 48;2;r;g;b. */
  readonly bg: string | undefined;
  readonly bold: boolean;
  readonly underline: boolean;
  /** URL of the open OSC 8 hyperlink at this cell. */
  readonly link: string | undefined;
}

const PLAIN: CellStyle = { fg: undefined, bg: undefined, bold: false, underline: false, link: undefined };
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

function applySimpleCode(style: CellStyle, code: string): CellStyle {
  switch (code) {
    case '0':
    case '':
      return { ...PLAIN, link: style.link };
    case '1':
      return { ...style, bold: true };
    case '22':
      return { ...style, bold: false };
    case '4':
      return { ...style, underline: true };
    case '24':
      return { ...style, underline: false };
    case '39':
      return { ...style, fg: undefined };
    case '49':
      return { ...style, bg: undefined };
    default:
      return style;
  }
}

/** Parses an Ink frame with SGR codes and OSC 8 hyperlinks into plain rows and styled cells. */
export class AnsiFrame {
  private constructor(
    readonly rows: readonly string[],
    private readonly styles: readonly (readonly CellStyle[])[]
  ) {}

  /** Consumes SGR (`ESC [ ... m`) and OSC 8 (`ESC ] 8 ; ; url BEL|ST`) sequences; neither takes a cell. */
  static parse(raw: string): AnsiFrame {
    const rows: string[] = [''];
    const styles: CellStyle[][] = [[]];
    let style = PLAIN;
    let index = 0;
    while (index < raw.length) {
      const rest = raw.slice(index);
      const csi = CSI.exec(rest);
      const osc = csi === null ? OSC.exec(rest) : null;
      if (csi !== null) {
        if (csi[2] === 'm') {
          style = applySgr(style, csi[1] ?? '');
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

    return new AnsiFrame(rows, styles);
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
