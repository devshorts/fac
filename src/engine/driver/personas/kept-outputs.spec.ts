import { describe, expect, it } from 'vitest';

import type { RunRecord } from '../../../tasks/task-state.js';

import { deliveryOf, keptOutputs, repeatedDelivery } from './kept-outputs.js';

function personaRun(patch: Partial<RunRecord> = {}): RunRecord {
  return {
    runId: 'r1',
    stage: 'review',
    kind: 'persona',
    persona: 'critic',
    startedAt: '2026-01-01T00:00:00.000Z',
    ...patch,
  };
}

/** Reads from the given files instead of a task folder. */
function reader(files: Record<string, string>): (name: string) => string | undefined {
  return name => files[name];
}

function reviewDelivery(feedback?: string) {
  return deliveryOf(['review.md'], { feedback, read: reader({ 'review.md': '# Review' }) });
}

const critic = { stage: 'review', persona: 'critic', feedback: undefined };
const delivery = reviewDelivery();
const delivered = personaRun({ delivery });

describe('repeatedDelivery', () => {
  it.each([
    { after: 'nothing', later: [] },
    { after: 'a setup run', later: [personaRun({ kind: 'setup', persona: undefined })] },
    { after: 'a run of another persona of the stage', later: [personaRun({ persona: 'tester' })] },
    { after: 'runs of the persona that did not pass', later: [personaRun(), personaRun({ exitCode: 2 })] },
  ])('finds the delivery followed by $after', ({ later }) => {
    expect(repeatedDelivery([delivered, ...later], critic)).toEqual(delivery);
  });

  it.each([
    { after: 'a run of another stage', later: [personaRun({ stage: 'build', persona: 'builder' })] },
    { after: 'a chat', later: [personaRun({ newInput: 'chat' })] },
    { after: 'a run with new feedback that did not pass', later: [personaRun({ newInput: 'feedback' })] },
    { after: 'a run that took a message and did not pass', later: [personaRun({ newInput: 'message' })] },
    { after: 'a chat and a run that did not pass', later: [personaRun({ newInput: 'chat' }), personaRun()] },
  ])('finds nothing when $after came later', ({ later }) => {
    expect(repeatedDelivery([delivered, ...later], critic)).toBeUndefined();
  });

  it('finds nothing when the persona has not run', () => {
    expect(repeatedDelivery([], critic)).toBeUndefined();
  });

  it('finds the delivery of a run that passed with new input', () => {
    expect(repeatedDelivery([personaRun({ delivery, newInput: 'message' })], critic)).toEqual(delivery);
  });

  it('finds the delivery only for the feedback the run had', () => {
    const answered = reviewDelivery('look again');
    const runs = [personaRun({ delivery: answered })];

    expect(repeatedDelivery(runs, { ...critic, feedback: 'look again' })).toEqual(answered);
    expect(repeatedDelivery(runs, { ...critic, feedback: 'look again\n\nand at the docs' })).toBeUndefined();
    expect(repeatedDelivery(runs, critic)).toBeUndefined();
  });

  it('finds a delivery without digests only in the last run of the persona', () => {
    const old = { files: ['review.md'] };
    const runs = [personaRun({ delivery: old })];

    expect(repeatedDelivery(runs, critic)).toEqual(old);
    expect(repeatedDelivery([...runs, personaRun()], critic)).toBeUndefined();
  });

  it('keeps the runs of one persona with different scopes apart', () => {
    const scoped = personaRun({ scope: 'a/b', delivery: reviewDelivery() });

    expect(repeatedDelivery([delivered], { ...critic, scope: 'a/b' })).toBeUndefined();
    expect(repeatedDelivery([scoped, personaRun()], { ...critic, scope: 'a/b' })).toEqual(scoped.delivery);
  });
});

describe('keptOutputs', () => {
  const content = { 'review.md': '# Review', 'notes.md': '# Notes' };
  const both = deliveryOf(['review.md', 'notes.md'], { feedback: undefined, read: reader(content) });

  it.each([
    { files: 'every unchanged file', now: content, kept: ['review.md', 'notes.md'] },
    { files: 'no edited file', now: { ...content, 'notes.md': '# No' }, kept: ['review.md'] },
    { files: 'no missing file', now: { 'notes.md': '# Notes' }, kept: ['notes.md'] },
  ])('lists $files', ({ now, kept }) => {
    expect(keptOutputs(both, reader(now))).toEqual(kept);
  });

  it('lists every file of a delivery without digests', () => {
    expect(keptOutputs({ files: ['review.md'] }, reader({ 'review.md': '# Edited' }))).toEqual(['review.md']);
  });
});
