import type { RiskTier, TaskSize } from '../../config/schema.js';

export const SIZES: Readonly<Record<string, TaskSize>> = { SMALL: 'small', MEDIUM: 'medium', LARGE: 'large' };
export const RISKS: Readonly<Record<string, RiskTier>> = { LOW: 'low', MEDIUM: 'medium', HIGH: 'high' };

/** The words each kind of signal may carry. */
const SIGNAL_WORDS = {
  verdict: ['PASS', 'FAIL'],
  flag: ['YES', 'NO'],
  size: Object.keys(SIZES),
  risk: Object.keys(RISKS),
};

function signalPattern(prefix: string, words: readonly string[]): RegExp {
  return new RegExp(`${prefix}:[\\s*_\`]*(${words.join('|')})\\b`, 'gi');
}

export const VERDICT = signalPattern('VERDICT', SIGNAL_WORDS.verdict);
export const NEEDS_HUMAN = signalPattern('NEEDS_HUMAN', SIGNAL_WORDS.flag);
export const SIZE = signalPattern(String.raw`\bSIZE`, SIGNAL_WORDS.size);
export const RISK = signalPattern(String.raw`\bRISK`, SIGNAL_WORDS.risk);

/** `name` is upper snake case (SignalNameSchema), so it needs no escaping. */
export function flagPattern(name: string): RegExp {
  return signalPattern(String.raw`\b${name}`, SIGNAL_WORDS.flag);
}

/** The words of every signal except RISK, whose words (HIGH, LOW) also end ordinary prose lines. */
const NON_RISK_WORDS = Object.entries(SIGNAL_WORDS)
  .filter(([kind]) => kind !== 'risk')
  .flatMap(([, words]) => words);

/** A whole line that is one signal of any name; a RISK line counts only under the name RISK. */
export const SIGNAL_LINE = new RegExp(
  `^(?:[A-Z][A-Z0-9_]*:[\\s*_\`]*(?:${NON_RISK_WORDS.join('|')})|RISK:[\\s*_\`]*(?:${SIGNAL_WORDS.risk.join('|')}))$`,
  'i'
);
