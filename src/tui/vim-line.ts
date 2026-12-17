/** One key press; `char` is one code point. */
export type VimKey = 'backspace' | 'enter' | 'esc' | 'left' | 'right' | { readonly char: string };

export interface VimSnapshot {
  readonly text: string;
  /** Code-point index. */
  readonly cursor: number;
}

interface VimInsert extends VimSnapshot {
  /** The cursor is 0..length. */
  readonly mode: 'insert';
  /** Oldest first. */
  readonly undo: readonly VimSnapshot[];
  /** Before the command that opened this INSERT session; becomes an undo step when the session changed the text. */
  readonly before: VimSnapshot;
}

interface VimNormal extends VimSnapshot {
  /** The cursor is on a character, or 0 on an empty line. */
  readonly mode: 'normal';
  readonly undo: readonly VimSnapshot[];
  /** The operator that waits for its motion. */
  readonly pending: 'c' | 'd' | undefined;
}

export type VimLine = VimInsert | VimNormal;

export interface VimStep {
  readonly line: VimLine;
  readonly effect: 'cancel' | 'none' | 'submit';
}

type CharClass = 'blank' | 'other' | 'word';

function charClass(char: string): CharClass {
  if (/\s/.test(char)) {
    return 'blank';
  }

  return /\w/.test(char) ? 'word' : 'other';
}

/** The index after the run of same-class characters that holds `from`. */
function runEnd(chars: readonly string[], from: number): number {
  const start = chars[from];
  if (start === undefined) {
    return chars.length;
  }
  const end = chars.findIndex((char, index) => index > from && charClass(char) !== charClass(start));

  return end < 0 ? chars.length : end;
}

function isBlankAt(chars: readonly string[], index: number): boolean {
  const char = chars[index];

  return char !== undefined && charClass(char) === 'blank';
}

/** The start of the next word, or the length of the line when no word follows. */
function nextWordStart(chars: readonly string[], cursor: number): number {
  const end = isBlankAt(chars, cursor) ? cursor : runEnd(chars, cursor);

  return isBlankAt(chars, end) ? runEnd(chars, end) : end;
}

/** The last character of the next word, or of the line when no word follows. */
function nextWordEnd(chars: readonly string[], cursor: number): number {
  const next = cursor + 1;
  const start = isBlankAt(chars, next) ? runEnd(chars, next) : next;

  return runEnd(chars, start) - 1;
}

function previousWordStart(chars: readonly string[], cursor: number): number {
  const reversed = chars.slice(0, cursor).reverse();
  const end = isBlankAt(reversed, 0) ? runEnd(reversed, 0) : 0;

  return cursor - runEnd(reversed, end);
}

function firstNonBlank(chars: readonly string[]): number {
  return isBlankAt(chars, 0) ? runEnd(chars, 0) : 0;
}

type Motion = (chars: readonly string[], cursor: number) => number;

/** Where each motion goes; the caller keeps the result on a character. */
const MOTIONS: ReadonlyMap<string, Motion> = new Map<string, Motion>([
  ['h', (_chars, cursor) => cursor - 1],
  ['l', (_chars, cursor) => cursor + 1],
  ['0', () => 0],
  ['$', chars => chars.length - 1],
  ['w', nextWordStart],
  ['b', previousWordStart],
  ['e', nextWordEnd],
]);

/** Where the cursor goes for each command that starts INSERT without deleting. */
const INSERTS: ReadonlyMap<string, Motion> = new Map<string, Motion>([
  ['i', (_chars, cursor) => cursor],
  ['a', (chars, cursor) => Math.min(cursor + 1, chars.length)],
  ['I', firstNonBlank],
  ['A', chars => chars.length],
  ['o', chars => chars.length],
]);

/** The characters an edit deletes, from `from` up to `to`. */
interface Range {
  readonly from: number;
  readonly to: number;
}

function onCharacter(cursor: number, length: number): number {
  return Math.max(Math.min(cursor, length - 1), 0);
}

function withoutRange(line: VimSnapshot, { from, to }: Range): VimSnapshot {
  const chars = Array.from(line.text);

  return { text: [...chars.slice(0, from), ...chars.slice(to)].join(''), cursor: from };
}

function snapshotOf({ text, cursor }: VimLine): VimSnapshot {
  return { text, cursor };
}

function undoAfter(undo: readonly VimSnapshot[], before: VimSnapshot, text: string): readonly VimSnapshot[] {
  return before.text === text ? undo : [...undo, before];
}

function toNormal({ text, cursor }: VimSnapshot, undo: readonly VimSnapshot[]): VimNormal {
  return { mode: 'normal', text, cursor: onCharacter(cursor, Array.from(text).length), undo, pending: undefined };
}

function toInsert(line: VimNormal, start: VimSnapshot): VimInsert {
  return { mode: 'insert', ...start, undo: line.undo, before: snapshotOf(line) };
}

function deleteRange(line: VimNormal, range: Range): VimNormal {
  const edited = withoutRange(line, range);

  return toNormal(edited, undoAfter(line.undo, snapshotOf(line), edited.text));
}

function changeRange(line: VimNormal, range: Range): VimInsert {
  return toInsert(line, withoutRange(line, range));
}

function undoLast(line: VimNormal): VimNormal {
  const last = line.undo.at(-1);

  return last === undefined ? line : toNormal(last, line.undo.slice(0, -1));
}

function stay(line: VimLine): VimStep {
  return { line, effect: 'none' };
}

function pressInsertKey(line: VimInsert, key: Exclude<VimKey, 'enter'>): VimStep {
  const { text, cursor, undo, before } = line;
  const chars = Array.from(text);

  switch (key) {
    case 'esc':
      return stay(toNormal({ text, cursor: cursor - 1 }, undoAfter(undo, before, text)));
    case 'left':
      return stay({ ...line, cursor: Math.max(cursor - 1, 0) });
    case 'right':
      return stay({ ...line, cursor: Math.min(cursor + 1, chars.length) });
    case 'backspace':
      return stay(cursor === 0 ? line : { ...line, ...withoutRange(line, { from: cursor - 1, to: cursor }) });
    default:
      return stay({
        ...line,
        text: [...chars.slice(0, cursor), key.char, ...chars.slice(cursor)].join(''),
        cursor: cursor + 1,
      });
  }
}

/** The key after `d` or `c`: the operator repeated takes the line, `w` a word, and any other key drops the operator. */
function pressOperatorKey(line: VimNormal, operator: 'c' | 'd', key: string | undefined): VimLine {
  const chars = Array.from(line.text);
  const apply = operator === 'c' ? changeRange : deleteRange;
  const idle: VimNormal = { ...line, pending: undefined };

  if (key === operator) {
    return apply(idle, { from: 0, to: chars.length });
  }
  if (key !== 'w') {
    return idle;
  }
  const wordOnly = operator === 'c' && !isBlankAt(chars, line.cursor);

  return apply(idle, { from: line.cursor, to: (wordOnly ? runEnd : nextWordStart)(chars, line.cursor) });
}

function pressCommand(line: VimNormal, command: string): VimLine {
  const chars = Array.from(line.text);
  const { text, cursor } = line;
  const motion = MOTIONS.get(command);
  if (motion !== undefined) {
    return { ...line, cursor: onCharacter(motion(chars, cursor), chars.length) };
  }
  const insertAt = INSERTS.get(command);
  if (insertAt !== undefined) {
    return toInsert(line, { text, cursor: insertAt(chars, cursor) });
  }

  switch (command) {
    case 'c':
    case 'd':
      return { ...line, pending: command };
    case 'x':
      return deleteRange(line, { from: cursor, to: cursor + 1 });
    case 'D':
      return deleteRange(line, { from: cursor, to: chars.length });
    case 'C':
      return changeRange(line, { from: cursor, to: chars.length });
    case 'u':
      return undoLast(line);
    default:
      return line;
  }
}

function commandOf(key: Exclude<VimKey, 'enter' | 'esc'>): string | undefined {
  switch (key) {
    case 'left':
      return 'h';
    case 'right':
      return 'l';
    case 'backspace':
      return undefined;
    default:
      return key.char;
  }
}

function pressNormalKey(line: VimNormal, key: Exclude<VimKey, 'enter'>): VimStep {
  if (line.pending !== undefined) {
    return stay(pressOperatorKey(line, line.pending, key === 'esc' ? undefined : commandOf(key)));
  }
  if (key === 'esc') {
    return { line, effect: 'cancel' };
  }
  const command = commandOf(key);

  return stay(command === undefined ? line : pressCommand(line, command));
}

/** INSERT with the cursor at the end and no undo. */
export function startVimLine(text: string): VimLine {
  const start = { text, cursor: Array.from(text).length };

  return { mode: 'insert', ...start, undo: [], before: start };
}

/** The line after one key, and what the input must do about it. */
export function pressVimKey(line: VimLine, key: VimKey): VimStep {
  if (key === 'enter') {
    return { line, effect: 'submit' };
  }

  return line.mode === 'insert' ? pressInsertKey(line, key) : pressNormalKey(line, key);
}
