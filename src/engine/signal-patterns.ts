import type { TaskSize } from '../config/schema.js';

export const SIZES: Readonly<Record<string, TaskSize>> = { SMALL: 'small', MEDIUM: 'medium', LARGE: 'large' };

/** The words each kind of signal may carry. */
const SIGNAL_WORDS = {
  verdict: ['PASS', 'FAIL'],
  flag: ['YES', 'NO'],
  size: Object.keys(SIZES),
};

function signalPattern(prefix: string, words: readonly string[]): RegExp {
  return new RegExp(`${prefix}:[\\s*_\`]*(${words.join('|')})\\b`, 'gi');
}

export const VERDICT = signalPattern('VERDICT', SIGNAL_WORDS.verdict);
export const NEEDS_HUMAN = signalPattern('NEEDS_HUMAN', SIGNAL_WORDS.flag);
export const SIZE = signalPattern(String.raw`\bSIZE`, SIGNAL_WORDS.size);

/** `name` is upper snake case (SignalNameSchema), so it needs no escaping. */
export function flagPattern(name: string): RegExp {
  return signalPattern(String.raw`\b${name}`, SIGNAL_WORDS.flag);
}

/** A whole line that is one signal of any name. */
export const SIGNAL_LINE = new RegExp(
  `^[A-Z][A-Z0-9_]*:[\\s*_\`]*(?:${Object.values(SIGNAL_WORDS).flat().join('|')})$`,
  'i'
);
