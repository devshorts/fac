import { describe, expect, it } from 'vitest';

import type { RunRecord } from '../tasks/task-state.js';

import { deliveryOf, keptOutputs } from './kept-outputs.js';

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

const critic = { stage: 'review', persona: 'critic', feedback: undefined };
const delivered = personaRun({ delivery: deliveryOf(['review.md'], undefined) });

describe('keptOutputs', () => {
  it.each([
    { after: 'nothing', later: [] },
    { after: 'a setup run', later: [personaRun({ kind: 'setup', persona: undefined })] },
    { after: 'a run of another persona of the stage', later: [personaRun({ persona: 'tester' })] },
  ])('lists the files of the last run followed by $after', ({ later }) => {
    expect(keptOutputs([delivered, ...later], critic)).toEqual(['review.md']);
  });

  it.each([
    { after: 'a run of another stage', later: [personaRun({ stage: 'build', persona: 'builder' })] },
    { after: 'a run of the persona that delivered nothing', later: [personaRun()] },
  ])('lists nothing when $after came later', ({ later }) => {
    expect(keptOutputs([delivered, ...later], critic)).toEqual([]);
  });

  it('lists nothing when the persona has not run', () => {
    expect(keptOutputs([], critic)).toEqual([]);
  });

  it('lists the files only for the feedback the run had', () => {
    const runs = [personaRun({ delivery: deliveryOf(['review.md'], 'look again') })];

    expect(keptOutputs(runs, { ...critic, feedback: 'look again' })).toEqual(['review.md']);
    expect(keptOutputs(runs, { ...critic, feedback: 'look again\n\nand at the docs' })).toEqual([]);
    expect(keptOutputs(runs, critic)).toEqual([]);
  });
});
