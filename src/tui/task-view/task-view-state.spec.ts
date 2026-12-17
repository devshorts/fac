import { describe, expect, it } from 'vitest';

import {
  clampScroll,
  FOLLOW,
  INITIAL_VIEW,
  resolveView,
  shownFile,
  type ViewState,
  withReaderFocused,
} from './task-view-state.js';

describe('clampScroll', () => {
  it.each([
    { offset: -3, lineCount: 40, viewport: 10, expected: 0 },
    { offset: 5, lineCount: 40, viewport: 10, expected: 5 },
    { offset: FOLLOW, lineCount: 40, viewport: 10, expected: 30 },
    { offset: FOLLOW, lineCount: 4, viewport: 10, expected: 0 },
  ])(
    'clamps $offset over $lineCount lines in $viewport rows to $expected',
    ({ offset, lineCount, viewport, expected }) => {
      expect(clampScroll(offset, lineCount, viewport)).toBe(expected);
    }
  );
});

describe('resolveView', () => {
  it('clamps the selected file to the files that remain', () => {
    const state: ViewState = { ...INITIAL_VIEW, tab: 'context', file: 5 };

    expect(resolveView(state, 2).file).toBe(1);
    expect(resolveView(state, 0).file).toBe(0);
  });

  it('keeps a state whose file still exists', () => {
    const state: ViewState = { ...INITIAL_VIEW, tab: 'context', file: 1 };

    expect(resolveView(state, 2)).toBe(state);
  });

  it('moves focus from the reader to the list when no files remain', () => {
    const state: ViewState = { ...INITIAL_VIEW, tab: 'context', focus: 'reader', file: 1 };

    expect(resolveView(state, 0)).toMatchObject({ focus: 'panel', file: 0 });
  });
});

describe('shownFile', () => {
  const files = ['brief.md', 'findings.md'];

  it('names brief.md on Brief while it exists', () => {
    const state: ViewState = { ...INITIAL_VIEW, tab: 'brief', file: 1 };

    expect(shownFile(state, files)).toBe('brief.md');
    expect(shownFile(state, ['findings.md'])).toBeUndefined();
  });

  it('names the selected file on Context while it exists', () => {
    const state: ViewState = { ...INITIAL_VIEW, tab: 'context', file: 1 };

    expect(shownFile(state, files)).toBe('findings.md');
    expect(shownFile(state, [])).toBeUndefined();
  });

  it.each(['overview', 'chat', 'files', 'log'] as const)('names no file on %s', tab => {
    expect(shownFile({ ...INITIAL_VIEW, tab }, files)).toBeUndefined();
  });
});

describe('withReaderFocused', () => {
  it('moves the focus to the reader on Context only', () => {
    const context: ViewState = { ...INITIAL_VIEW, tab: 'context', focus: 'panel', file: 1, scroll: 4 };
    const brief: ViewState = { ...INITIAL_VIEW, tab: 'brief', focus: 'panel' };

    expect(withReaderFocused(context)).toEqual({ ...context, focus: 'reader' });
    expect(withReaderFocused(brief)).toBe(brief);
  });
});
