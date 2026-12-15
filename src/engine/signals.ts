import type { ParseSignals } from './engine-contracts.js';

const VERDICT = /VERDICT:[\s*_`]*(PASS|FAIL)\b/gi;
const NEEDS_HUMAN = /NEEDS_HUMAN:[\s*_`]*(YES|NO)\b/gi;

function lastMatch(texts: readonly string[], pattern: RegExp): string | undefined {
  let found: string | undefined;
  for (const text of texts) {
    for (const match of text.matchAll(pattern)) {
      found = match[1]?.toUpperCase();
    }
  }
  return found;
}

export const parseSignals: ParseSignals = (turnTexts) => {
  const verdict = lastMatch(turnTexts, VERDICT);
  const needsHuman = lastMatch(turnTexts, NEEDS_HUMAN);
  return {
    ...(verdict === undefined ? {} : { verdict: verdict === 'PASS' ? 'pass' : 'fail' }),
    ...(needsHuman === undefined ? {} : { needsHuman: needsHuman === 'YES' }),
  };
};
