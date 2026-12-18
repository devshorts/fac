import type { ParseSignals } from '../engine-contracts.js';

import { parseNoChanges } from './no-changes-line.js';
import { flagPattern, NEEDS_HUMAN, RISK, RISKS, SIZE, SIZES, VERDICT } from './signal-patterns.js';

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
  const riskWord = lastMatch(turnTexts, RISK);
  const risk = riskWord === undefined ? undefined : RISKS[riskWord];
  const flags = parseFlags(turnTexts, flagNames);
  const noChanges = parseNoChanges(turnTexts.at(-1) ?? '');

  return {
    ...(verdict === undefined ? {} : { verdict: verdict === 'PASS' ? 'pass' : 'fail' }),
    ...(needsHuman === undefined ? {} : { needsHuman: needsHuman === 'YES' }),
    ...(size === undefined ? {} : { size }),
    ...(risk === undefined ? {} : { risk }),
    ...(flags === undefined ? {} : { flags }),
    ...(noChanges === undefined ? {} : { noChanges }),
  };
};
