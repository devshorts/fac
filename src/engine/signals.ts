import type { TaskSize } from '../config/schema.js';
import type { ParseSignals } from './engine-contracts.js';

const VERDICT = /VERDICT:[\s*_`]*(PASS|FAIL)\b/gi;
const NEEDS_HUMAN = /NEEDS_HUMAN:[\s*_`]*(YES|NO)\b/gi;
const SIZE = /\bSIZE:[\s*_`]*(SMALL|MEDIUM|LARGE)\b/gi;

const SIZES: Readonly<Record<string, TaskSize>> = { SMALL: 'small', MEDIUM: 'medium', LARGE: 'large' };

/** `name` is upper snake case (SignalNameSchema), so it needs no escaping. */
function flagPattern(name: string): RegExp {
  return new RegExp(`\\b${name}:[\\s*_\`]*(YES|NO)\\b`, 'gi');
}

function lastMatch(texts: readonly string[], pattern: RegExp): string | undefined {
  let found: string | undefined;

  for (const text of texts) {
    for (const match of text.matchAll(pattern)) {
      found = match[1]?.toUpperCase();
    }
  }

  return found;
}

function parseFlags(texts: readonly string[], names: readonly string[]): Record<string, boolean> | undefined {
  const found = names.flatMap(name => {
    const value = lastMatch(texts, flagPattern(name));

    return value === undefined ? [] : [[name, value === 'YES'] as const];
  });

  return found.length === 0 ? undefined : Object.fromEntries(found);
}

export const parseSignals: ParseSignals = (turnTexts, flagNames = []) => {
  const verdict = lastMatch(turnTexts, VERDICT);
  const needsHuman = lastMatch(turnTexts, NEEDS_HUMAN);
  const sizeWord = lastMatch(turnTexts, SIZE);
  const size = sizeWord === undefined ? undefined : SIZES[sizeWord];
  const flags = parseFlags(turnTexts, flagNames);

  return {
    ...(verdict === undefined ? {} : { verdict: verdict === 'PASS' ? 'pass' : 'fail' }),
    ...(needsHuman === undefined ? {} : { needsHuman: needsHuman === 'YES' }),
    ...(size === undefined ? {} : { size }),
    ...(flags === undefined ? {} : { flags }),
  };
};
