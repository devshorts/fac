import { describe, expect, it } from 'vitest';

import {
  clampScroll,
  FOLLOW,
  INITIAL_VIEW,
  resolveView,
  showFile,
  shownFile,
  tabLabel,
  tabStripCells,
  VIEW_TABS,
  type ViewState,
  withReaderFocused,
} from './task-view-state.js';

describe('tabLabel', () => {
  it('names the six tabs, with the file count on Context only', () => {
    expect(VIEW_TABS.map(tab => tabLabel(tab, 4))).toEqual([
      'Overview',
      'Chat',
      'Brief',
      'Context (4)',
      'Files',
      'Log',
    ]);
  });
});

describe('tabStripCells', () => {
  it('pads each label with a space on both sides and separates cells by one space', () => {
    const cells = tabStripCells(9);

    expect(cells.map(({ label, start, width }) => ({ label, start, width }))).toEqual([
      { label: 'Overview', start: 0, width: 10 },
      { label: 'Chat', start: 11, width: 6 },
      { label: 'Brief', start: 18, width: 7 },
      { label: 'Context (9)', start: 26, width: 13 },
      { label: 'Files', start: 40, width: 7 },
      { label: 'Log', start: 48, width: 5 },
    ]);
  });

  it('fits one line at 80 columns', () => {
    const last = tabStripCells(99).at(-1);

    expect((last?.start ?? 0) + (last?.width ?? 0)).toBeLessThanOrEqual(80);
  });
});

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

describe('showFile', () => {
  const files = ['brief.md', 'plan.md', 'design.md'];

  it('shows brief.md on the Brief tab at the top', () => {
    const state: ViewState = { ...INITIAL_VIEW, scroll: 7 };

    expect(showFile(state, files, 'brief.md')).toEqual({ ...INITIAL_VIEW, tab: 'brief', focus: 'panel', scroll: 0 });
  });

  it('selects another file on the Context tab with the list focused', () => {
    expect(showFile(INITIAL_VIEW, files, 'design.md')).toEqual({
      ...INITIAL_VIEW,
      tab: 'context',
      focus: 'panel',
      file: 2,
      scroll: 0,
    });
  });

  it('keeps the state for a missing or unknown file', () => {
    expect(showFile(INITIAL_VIEW, files, 'review.md')).toBe(INITIAL_VIEW);
    expect(showFile(INITIAL_VIEW, files, undefined)).toBe(INITIAL_VIEW);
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
