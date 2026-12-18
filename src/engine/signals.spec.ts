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
    {
      name: 'last verdict in a turn wins',
      turns: ['VERDICT: FAIL\nfixed\nVERDICT: PASS'],
      expected: { verdict: 'pass' },
    },
    {
      name: 'last verdict across turns wins',
      turns: ['VERDICT: PASS', 'VERDICT: FAIL'],
      expected: { verdict: 'fail' },
    },
    {
      name: 'verdict from an earlier turn survives',
      turns: ['VERDICT: PASS', 'thanks'],
      expected: { verdict: 'pass' },
    },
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
    { name: 'size', turns: ['SIZE: small'], expected: { size: 'small' } },
    { name: 'bold markdown size', turns: ['**SIZE: LARGE**'], expected: { size: 'large' } },
    { name: 'last size wins', turns: ['SIZE: LARGE', 'SIZE: MEDIUM'], expected: { size: 'medium' } },
    { name: 'size inside a longer name is not a size', turns: ['FONT_SIZE: LARGE'], expected: {} },
    { name: 'unknown size is ignored', turns: ['SIZE: HUGE'], expected: {} },
    { name: 'last risk wins', turns: ['RISK: HIGH', 'RISK: **low**'], expected: { risk: 'low' } },
    { name: 'risk beside size', turns: ['SIZE: SMALL\nRISK: MEDIUM'], expected: { size: 'small', risk: 'medium' } },
    { name: 'risk inside a longer name is not a risk', turns: ['CREDIT_RISK: LOW'], expected: {} },
    { name: 'unknown risk is ignored', turns: ['RISK: EXTREME'], expected: {} },
  ];

  it.each(cases)('$name', ({ turns, expected }) => {
    expect(parseSignals(turns)).toEqual(expected);
  });
});

describe('parseSignals flags', () => {
  it.each([
    {
      name: 'requested flag no',
      turns: ['FINDINGS: NO'],
      flags: ['FINDINGS'],
      expected: { flags: { FINDINGS: false } },
    },
    {
      name: 'requested flag yes',
      turns: ['**FINDINGS: yes**'],
      flags: ['FINDINGS'],
      expected: { flags: { FINDINGS: true } },
    },
    {
      name: 'last flag wins',
      turns: ['FINDINGS: YES', 'FINDINGS: NO'],
      flags: ['FINDINGS'],
      expected: { flags: { FINDINGS: false } },
    },
    { name: 'flag not requested', turns: ['FINDINGS: NO'], flags: [], expected: {} },
    { name: 'flag inside a longer name', turns: ['NO_FINDINGS: YES'], flags: ['FINDINGS'], expected: {} },
    { name: 'requested flag missing', turns: ['All done.'], flags: ['FINDINGS'], expected: {} },
  ])('$name', ({ turns, flags, expected }) => {
    expect(parseSignals(turns, flags)).toEqual(expected);
  });

  it('parses no flags when none are requested', () => {
    expect(parseSignals(['FINDINGS: NO'])).toEqual({});
  });
});

describe('parseSignals NO_CHANGES', () => {
  it.each([
    { name: 'reason on the line', turns: ['NO_CHANGES: YES works as designed'], reason: 'works as designed' },
    { name: 'lower case', turns: ['no_changes: yes works as designed'], reason: 'works as designed' },
    {
      name: 'separator before the reason',
      turns: ['NO_CHANGES: YES - works as designed'],
      reason: 'works as designed',
    },
    { name: 'bold signal', turns: ['**NO_CHANGES: YES** works as designed'], reason: 'works as designed' },
    { name: 'bold line', turns: ['**NO_CHANGES: YES works as designed**'], reason: 'works as designed' },
    { name: 'bold name', turns: ['**NO_CHANGES:** YES works as designed'], reason: 'works as designed' },
    { name: 'code line', turns: ['`NO_CHANGES: YES works as designed`'], reason: 'works as designed' },
    {
      name: 'reason on the line before',
      turns: ['Works as designed.\n\nNO_CHANGES: YES'],
      reason: 'Works as designed.',
    },
    { name: 'reason on the line after', turns: ['NO_CHANGES: YES\nWorks as designed.'], reason: 'Works as designed.' },
    {
      name: 'other signals are not the reason',
      turns: ['Works as designed.\nVERDICT: PASS\nNEEDS_HUMAN: NO\nNO_CHANGES: YES'],
      reason: 'Works as designed.',
    },
    {
      name: 'code at the start of the reason stays whole',
      turns: ['NO_CHANGES: YES `--force` already does this'],
      reason: '`--force` already does this',
    },
    {
      name: 'code at the end of a bold signal line stays whole',
      turns: ['**NO_CHANGES: YES** see `--force`'],
      reason: 'see `--force`',
    },
    {
      name: 'a RISK line is not the reason, other prose that ends in a risk word is',
      turns: ['Works as designed.\nPriority: High\nRISK: LOW\nNO_CHANGES: YES'],
      reason: 'Priority: High',
    },
    { name: 'fenced signal', turns: ['Works as designed.\n```\nNO_CHANGES: YES\n```'], reason: 'Works as designed.' },
    { name: 'no reason', turns: ['NO_CHANGES: YES'], reason: 'no reason given' },
    { name: 'last line wins', turns: ['NO_CHANGES: NO\nNO_CHANGES: YES fixed already'], reason: 'fixed already' },
  ])('ends the task: $name', ({ turns, reason }) => {
    expect(parseSignals(turns).noChanges).toEqual({ reason });
  });

  it.each([
    { name: 'NO', turns: ['NO_CHANGES: NO'] },
    { name: 'a later NO', turns: ['NO_CHANGES: YES fixed already\nNO_CHANGES: NO'] },
    { name: 'quoted in a sentence', turns: ['I could end with NO_CHANGES: YES but the bug is real.'] },
    { name: 'only in an earlier turn', turns: ['NO_CHANGES: YES fixed already', 'I found the bug after all.'] },
    { name: 'a longer word than YES', turns: ['NO_CHANGES: YESTERDAY'] },
    { name: 'no turn', turns: [] },
  ])('is absent: $name', ({ turns }) => {
    expect(parseSignals(turns)).not.toHaveProperty('noChanges');
  });
});
