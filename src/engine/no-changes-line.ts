import { SIGNAL_LINE } from './signal-patterns.js';

const SIGNAL = /^([\s*_`]*)NO_CHANGES:([\s*_`]*)(YES|NO)(?![a-z0-9])([*_`]*)(.*)$/i;
/** A hyphen, en dash or em dash, and the other marks that may set the reason apart from the signal. */
const LEADING_SEPARATORS = /^[\s\-\u2013\u2014:,.]+/;
const WRAPPED_IN_EMPHASIS = /^([*_`]+)(.*)\1$/;

const NO_REASON = 'no reason given';

interface SignalLine {
  saysYes: boolean;
  /** '' when the line gives none. */
  reason: string;
}

/** Drops emphasis or code marks that span the whole line and nothing less. */
function unwrapped(line: string): string {
  const trimmed = line.trim();
  const [, marks, inner] = WRAPPED_IN_EMPHASIS.exec(trimmed) ?? [];

  return marks === undefined || inner === undefined || inner.includes(marks) ? trimmed : inner.trim();
}

/** `**NO_CHANGES: YES why**` closes its emphasis at the end of the line, so the reason must give it back. */
function withoutClosing(text: string, opening: string): string {
  return opening !== '' && text.endsWith(opening) ? text.slice(0, -opening.length) : text;
}

function readSignalLine(line: string): SignalLine | undefined {
  const match = SIGNAL.exec(line.trimEnd());
  if (match === null) {
    return undefined;
  }
  const [, opening = '', afterName = '', word = '', afterWord = '', rest = ''] = match;
  const closedEarly = afterName.trim() !== '' || afterWord !== '';
  const text = closedEarly ? rest : withoutClosing(rest, opening.trim());

  return { saysYes: word.toUpperCase() === 'YES', reason: text.replace(LEADING_SEPARATORS, '').trim() };
}

/** The last line with words that is not itself a signal; '' when there is none. */
function lastProseLine(lines: readonly string[]): string {
  const prose = lines
    .filter(line => readSignalLine(line) === undefined)
    .map(unwrapped)
    .filter(line => /[\p{L}\p{N}]/u.test(line) && !SIGNAL_LINE.test(line));

  return prose.at(-1) ?? '';
}

/**
 * Reads the last line of `turn` that starts with `NO_CHANGES: YES|NO`; undefined unless it says YES. The reason follows
 * on that line; without one it is the last line of prose, else `no reason given`.
 */
export function parseNoChanges(turn: string): { reason: string } | undefined {
  const lines = turn.split(/\r?\n/);
  const signal = lines.map(readSignalLine).findLast(line => line !== undefined);
  if (signal?.saysYes !== true) {
    return undefined;
  }

  return { reason: signal.reason || lastProseLine(lines) || NO_REASON };
}
