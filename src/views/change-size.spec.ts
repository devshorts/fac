import { describe, expect, it } from 'vitest';

import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { changeSizeKey, diffTotalsLabel, diffTotalsParts, summarizeChanges } from './change-size.js';

describe('summarizeChanges', () => {
  it('totals the committed and the uncommitted files separately', () => {
    const summary = summarizeChanges({
      committed: [
        { path: 'a.ts', insertions: 10, deletions: 2 },
        { path: 'b.ts', insertions: 3, deletions: 0 },
      ],
      uncommitted: [{ path: 'a.ts', insertions: 1, deletions: 1 }],
    });

    expect(summary).toEqual({
      committed: { files: 2, insertions: 13, deletions: 2 },
      uncommitted: { files: 1, insertions: 1, deletions: 1 },
    });
  });
});

describe('diffTotalsParts', () => {
  it('gives the word for files on its own, for a caller that aligns the counts', () => {
    expect(diffTotalsParts({ files: 12, insertions: 340, deletions: 80 })).toEqual({
      files: '12 files',
      fileWord: 'files',
      insertions: '+340',
      deletions: '-80',
    });

    expect(diffTotalsParts({ files: 1, insertions: 2, deletions: 0 }).fileWord).toBe('file');
  });
});

describe('diffTotalsLabel', () => {
  it('says file or files with the line counts', () => {
    expect(diffTotalsLabel({ files: 12, insertions: 340, deletions: 80 })).toBe('12 files +340 -80');
    expect(diffTotalsLabel({ files: 1, insertions: 2, deletions: 0 })).toBe('1 file +2 -0');
  });
});

describe('changeSizeKey', () => {
  const started = agentRun('r1', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T10:00:00.000Z' });
  const ended = { ...started, endedAt: '2026-01-01T10:10:00.000Z' };

  it('changes with the task and with the number of ended runs only', () => {
    const running = changeSizeKey(taskView('T-001', { status: 'running', runs: [started] }));

    expect(changeSizeKey(taskView('T-001', { status: 'running', runs: [started] }))).toBe(running);
    expect(changeSizeKey(taskView('T-001', { status: 'running', runs: [ended] }))).not.toBe(running);
    expect(changeSizeKey(taskView('T-002', { status: 'running', runs: [started] }))).not.toBe(running);
  });
});
