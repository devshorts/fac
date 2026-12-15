/** 0-based cell coordinates (SGR reports 1-based; the parser subtracts 1). */
export type MouseEvent =
  | { readonly kind: 'press' | 'release'; readonly button: 'left' | 'middle' | 'right'; readonly x: number; readonly y: number }
  | { readonly kind: 'wheel'; readonly button: 'up' | 'down'; readonly x: number; readonly y: number };

export const MOUSE_REPORTING_ON = '\u001B[?1000h\u001B[?1006h';
export const MOUSE_REPORTING_OFF = '\u001B[?1006l\u001B[?1000l';

const REPORT = '\u001B?\\[<(\\d+);(\\d+);(\\d+)([Mm])';
const ONLY_REPORTS = new RegExp(`^(?:${REPORT})+$`);
const BUTTONS = ['left', 'middle', 'right'] as const;
const WHEEL_BIT = 64;
const MOTION_BIT = 32;

/** The event of one SGR report; undefined for motion and for reports with no button (legacy release code 3). */
function reportEvent(match: RegExpMatchArray): MouseEvent | undefined {
  const code = Number(match[1]);
  const x = Number(match[2]) - 1;
  const y = Number(match[3]) - 1;
  const pressed = match[4] === 'M';
  if ((code & MOTION_BIT) !== 0) return undefined;
  if ((code & WHEEL_BIT) !== 0) {
    return pressed ? { kind: 'wheel', button: (code & 1) === 0 ? 'up' : 'down', x, y } : undefined;
  }
  const button = BUTTONS[code & 3];
  if (button === undefined) return undefined;
  return { kind: pressed ? 'press' : 'release', button, x, y };
}

/**
 * Every complete SGR mouse report inside a raw stdin chunk, which may also hold key bytes. Ink drops mouse
 * reports before useInput, so the raw chunk is the only place they appear.
 */
export function mouseEventsIn(chunk: string): MouseEvent[] {
  return [...chunk.matchAll(new RegExp(REPORT, 'g'))].flatMap((match) => {
    const event = reportEvent(match);
    return event === undefined ? [] : [event];
  });
}

/**
 * Parses one input string made only of SGR mouse reports (`ESC [ < b ; x ; y M|m`, repeated); the leading
 * ESC is optional. Returns undefined when any part of `input` is not a mouse report.
 */
export function parseMouseInput(input: string): readonly MouseEvent[] | undefined {
  return ONLY_REPORTS.test(input) ? mouseEventsIn(input) : undefined;
}
