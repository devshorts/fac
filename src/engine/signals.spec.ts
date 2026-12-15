import { describe, expect, it } from 'vitest';

import { parseSignals } from './signals.js';

describe('parseSignals', () => {
  const cases: Array<{ name: string; turns: string[]; expected: ReturnType<typeof parseSignals> }> = [
    { name: 'no turns', turns: [], expected: {} },
    { name: 'no signals', turns: ['All done.'], expected: {} },
    { name: 'verdict pass', turns: ['Looks good.\nVERDICT: PASS'], expected: { verdict: 'pass' } },
    { name: 'verdict fail', turns: ['Bugs.\nVERDICT: FAIL'], expected: { verdict: 'fail' } },
    { name: 'lowercase verdict', turns: ['verdict: pass'], expected: { verdict: 'pass' } },
    { name: 'bold markdown verdict', turns: ['**VERDICT: FAIL**'], expected: { verdict: 'fail' } },
    { name: 'last verdict in a turn wins', turns: ['VERDICT: FAIL\nfixed\nVERDICT: PASS'], expected: { verdict: 'pass' } },
    { name: 'last verdict across turns wins', turns: ['VERDICT: PASS', 'VERDICT: FAIL'], expected: { verdict: 'fail' } },
    { name: 'verdict from an earlier turn survives', turns: ['VERDICT: PASS', 'thanks'], expected: { verdict: 'pass' } },
    { name: 'needs human yes', turns: ['NEEDS_HUMAN: YES'], expected: { needsHuman: true } },
    { name: 'needs human no', turns: ['NEEDS_HUMAN: no'], expected: { needsHuman: false } },
    { name: 'last needs human wins', turns: ['NEEDS_HUMAN: YES', 'NEEDS_HUMAN: NO'], expected: { needsHuman: false } },
    {
      name: 'both signals',
      turns: ['Review\nVERDICT: PASS\nNEEDS_HUMAN: NO'],
      expected: { verdict: 'pass', needsHuman: false },
    },
    { name: 'partial word is not a verdict', turns: ['VERDICT: PASSABLE'], expected: {} },
    { name: 'unknown value is ignored', turns: ['VERDICT: MAYBE'], expected: {} },
  ];

  it.each(cases)('$name', ({ turns, expected }) => {
    expect(parseSignals(turns)).toEqual(expected);
  });
});
