import { describe, expect, it } from 'vitest';

import { combinePersonaResults, type PersonaOutcome, type PersonaResult } from './persona-results.js';

const STOPPED: PersonaOutcome = { kind: 'stopped' };
const ERROR: PersonaOutcome = { kind: 'error', reason: 'salt exited with code 2' };
const FAIL: PersonaOutcome = { kind: 'fail', reason: 'heat verdict FAIL', failureContext: 'too hot' };
const BLOCKED: PersonaOutcome = { kind: 'blocked', reason: 'git commit failed', failureContext: 'hook output' };
const PASS: PersonaOutcome = { kind: 'pass' };
const NO_CHANGES: PersonaOutcome = { kind: 'no-changes', persona: 'sour', reason: 'works as designed' };
const LIMIT: PersonaOutcome = { kind: 'limit', note: 'taste reached the task limit' };

function results(...outcomes: PersonaOutcome[]): PersonaResult[] {
  return outcomes.map(result => ({ result, written: undefined }));
}

describe('combinePersonaResults', () => {
  it.each([
    { kinds: 'all pass', outcomes: [PASS, PASS, PASS], expected: 'pass' },
    { kinds: 'one failure among passes', outcomes: [PASS, FAIL, PASS], expected: 'fail' },
    { kinds: 'a failure before an error', outcomes: [FAIL, ERROR, PASS], expected: 'error' },
    { kinds: 'a failure before a block', outcomes: [FAIL, BLOCKED], expected: 'blocked' },
    { kinds: 'an error before a block', outcomes: [ERROR, BLOCKED], expected: 'error' },
    { kinds: 'an error before a stop', outcomes: [FAIL, ERROR, STOPPED], expected: 'stopped' },
    { kinds: 'an error before a limit', outcomes: [ERROR, LIMIT], expected: 'limit' },
    { kinds: 'a limit before a stop', outcomes: [LIMIT, STOPPED], expected: 'stopped' },
    { kinds: 'no changes among passes', outcomes: [PASS, NO_CHANGES, PASS], expected: 'no-changes' },
    { kinds: 'no changes before a failure', outcomes: [NO_CHANGES, FAIL], expected: 'fail' },
    { kinds: 'no changes before a block', outcomes: [NO_CHANGES, BLOCKED], expected: 'blocked' },
    { kinds: 'no changes before an error', outcomes: [NO_CHANGES, ERROR], expected: 'error' },
    { kinds: 'no changes before a stop', outcomes: [NO_CHANGES, STOPPED], expected: 'stopped' },
  ])('turns $kinds into $expected', ({ outcomes, expected }) => {
    expect(combinePersonaResults(results(...outcomes)).kind).toBe(expected);
  });

  it('joins the notes of the limits and gives equal ones once', () => {
    const other: PersonaOutcome = { kind: 'limit', note: 'taste reached the run limit' };

    expect(combinePersonaResults(results(LIMIT, other, LIMIT))).toEqual({
      kind: 'limit',
      note: 'taste reached the task limit; taste reached the run limit',
    });
  });

  it('joins the reasons of every error and leaves out the failures', () => {
    const second: PersonaOutcome = { kind: 'error', reason: 'sour exited with code 1' };

    const combined = combinePersonaResults(results(ERROR, FAIL, second));

    expect(combined).toEqual({ kind: 'error', reason: 'salt exited with code 2; sour exited with code 1' });
  });

  it('gives the reason and files of each failure and the files of each pass, in order', () => {
    const combined = combinePersonaResults([
      { result: PASS, written: '## salt.md\n\nfine' },
      { result: FAIL, written: '## heat.md\n\nburnt' },
      { result: PASS, written: undefined },
      { result: { kind: 'fail', reason: 'sour gave no verdict', failureContext: 'unsure' }, written: undefined },
    ]);

    expect(combined).toEqual({
      kind: 'fail',
      reason: 'heat verdict FAIL; sour gave no verdict',
      failureContext: [
        '## salt.md\n\nfine',
        'heat verdict FAIL',
        '## heat.md\n\nburnt',
        'sour gave no verdict',
        'unsure',
      ].join('\n\n'),
    });
  });

  it('joins the reasons of every block and gives the context of the whole round', () => {
    const second: PersonaOutcome = { kind: 'blocked', reason: 'git push failed', failureContext: 'no access' };

    const combined = combinePersonaResults(results(FAIL, BLOCKED, second));

    expect(combined).toEqual({
      kind: 'blocked',
      reason: 'git commit failed; git push failed',
      failureContext: [
        'heat verdict FAIL',
        'too hot',
        'git commit failed',
        'hook output',
        'git push failed',
        'no access',
      ].join('\n\n'),
    });
  });

  it('keeps the first of several no-changes results', () => {
    const second: PersonaOutcome = { kind: 'no-changes', persona: 'heat', reason: 'fixed already' };

    expect(combinePersonaResults(results(PASS, NO_CHANGES, second))).toEqual(NO_CHANGES);
  });

  it('gives a reason that is also the failure context once', () => {
    const reason = 'heat did not write heat.md';

    const combined = combinePersonaResults(results({ kind: 'fail', reason, failureContext: reason }));

    expect(combined).toEqual({ kind: 'fail', reason, failureContext: reason });
  });

  it.each([
    { signals: [false, false], needsHuman: false },
    { signals: [false, true], needsHuman: true },
    { signals: [false, undefined], needsHuman: true },
  ])('needs a human unless every persona said no: $signals', ({ signals, needsHuman }) => {
    const combined = combinePersonaResults(results(...signals.map(signal => ({ ...PASS, needsHuman: signal }))));

    expect(combined).toEqual({ kind: 'pass', needsHuman });
  });

  it('rejects an empty round instead of passing it', () => {
    expect(() => combinePersonaResults([])).toThrow('no persona ran');
  });
});
