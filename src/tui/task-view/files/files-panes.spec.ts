import { describe, expect, it } from 'vitest';

import type { ChangesRead } from './changes-read.js';

import { buildChangeSet, type ChangeSet } from '../../../git/change-set.js';
import { parseUnifiedDiff } from '../../../git/unified-diff.js';
import { addedFile, changedFile, changedHunk, sampleChangeSet } from '../../../testing/changed-file-fixtures.js';
import { lineText, span, type StyledLine } from '../../text/styled-text.js';
import { INITIAL_VIEW, type ViewState } from '../task-view-state.js';
import { changeTreeRows } from './change-tree.js';
import { diffPane, filesListLines, filesStatusLines, type FilesTabData } from './files-panes.js';

const LIST = { listWidth: 36, listRows: 5, tree: [] };
const KEYS = { reload: 'u', showMore: 'e' };

function at(overrides: Partial<ViewState> = {}): ViewState {
  return { ...INITIAL_VIEW, tab: 'files', focus: 'panel', ...overrides };
}

function shownText(lines: readonly StyledLine[]): [string, string | undefined][] {
  return lines.map(line => [lineText(line), line.spans[0]?.tone]);
}

function read(...args: Parameters<typeof sampleChangeSet>): ChangesRead {
  return { kind: 'read', set: sampleChangeSet(...args) };
}

function stateOf(changes: ChangesRead) {
  return {
    list: shownText(filesListLines(changes, at(), LIST)),
    diff: shownText(diffPane({ changes, keys: KEYS }, at(), 40).lines),
    heading: diffPane({ changes, keys: KEYS }, at(), 40).heading,
  };
}

describe('the Files tab with no file to show', () => {
  it.each<{ name: string; changes: ChangesRead; list: [string, string][]; diff: [string, string][] }>([
    {
      name: 'the changes still being read',
      changes: { kind: 'loading' },
      list: [['Reading the changes...', 'dim']],
      diff: [['Reading the changes...', 'dim']],
    },
    {
      name: 'no changes yet',
      changes: read([]),
      list: [
        ['0 files', 'text'],
        ['No changes yet.', 'dim'],
      ],
      diff: [
        ['The branch and worktree match', 'dim'],
        ['origin/main.', 'dim'],
      ],
    },
    {
      name: 'worktree and branch gone',
      changes: read([], { kind: 'gone' }),
      list: [['No changes to show.', 'dim']],
      diff: [
        ['The worktree was cleaned up and the', 'dim'],
        ['branch is gone.', 'dim'],
      ],
    },
    {
      name: 'git failed',
      changes: {
        kind: 'failed',
        message: 'fatal: bad object 4cca6425b8d6c72b088e4f7683fbf8cd9313d20f',
        unexpected: false,
      },
      list: [['Could not read the changes.', 'red']],
      diff: [
        ['fatal: bad object', 'red'],
        ['4cca6425b8d6c72b088e4f7683fbf8cd9313d20f', 'red'],
        ['u retries.', 'dim'],
      ],
    },
  ])('$name', ({ changes, list, diff }) => {
    expect(stateOf(changes)).toEqual({ list, diff, heading: undefined });
  });
});

describe('the Files tab during a search', () => {
  const FILES = [changedFile('lib/one.ts'), changedFile('src/two.ts')];

  function listOf(changeSearch: string) {
    const state = at({ changeSearch });

    return shownText(filesListLines(read(FILES), state, { ...LIST, tree: changeTreeRows(FILES, state) }));
  }

  it('counts the matches in place of the summary', () => {
    expect(listOf('two')).toEqual([
      ['1 of 2 files matching "two"', 'text'],
      ['    \u25be src/', 'dim'],
      [expect.stringContaining('two.ts'), 'ink'],
    ]);
  });

  it('names the text that no file matches', () => {
    expect(listOf('zebra')).toEqual([
      ['0 of 2 files matching "zebra"', 'text'],
      ['No file matches "zebra".', 'dim'],
    ]);
  });
});

describe('diffPane', () => {
  it.each([
    { file: changedFile('a.ts', { commit: 'both' }), subtitle: 'modified, committed + uncommitted' },
    { file: addedFile('a.ts', 2), subtitle: 'added, committed' },
    { file: changedFile('a.ts', { status: 'deleted', commit: 'uncommitted' }), subtitle: 'deleted, uncommitted' },
    { file: changedFile('a.ts', { status: 'renamed', oldPath: 'b.ts' }), subtitle: 'renamed from b.ts, committed' },
  ])('heads the diff with the path and "$subtitle"', ({ file, subtitle }) => {
    expect(diffPane({ changes: read([file]), keys: KEYS }, at(), 60).heading).toEqual({ title: 'a.ts', subtitle });
  });

  it.each([
    { name: 'a binary file', file: changedFile('a.png', { binary: true, hunks: [] }), text: 'Binary file changed.' },
    {
      name: 'a pure rename',
      file: changedFile('b.ts', { status: 'renamed', oldPath: 'a.ts', hunks: [] }),
      text: 'Renamed with no content changes.',
    },
    { name: 'an empty new file', file: changedFile('b.ts', { status: 'added', hunks: [] }), text: 'Empty file.' },
    { name: 'a mode change', file: changedFile('b.sh', { hunks: [] }), text: 'Only the file mode changed.' },
  ])('says what happened to $name', ({ file, text }) => {
    const pane = diffPane({ changes: read([file]), keys: KEYS }, at(), 60);

    expect(shownText(pane.lines)).toEqual([[text, 'dim']]);
    expect(pane.hunk).toBeUndefined();
  });

  it('shows the same note for a binary file whatever its content, so a reload has nothing to update', () => {
    const paneOf = (blob: string) => {
      const full = parseUnifiedDiff(
        `diff --git a/a.png b/a.png\nindex 1111111..${blob} 100644\nBinary files a/a.png and b/a.png differ\n`
      );

      const set = buildChangeSet({ kind: 'worktree', base: 'origin/main' }, { full, committed: [], uncommitted: full });

      return diffPane({ changes: { kind: 'read', set }, keys: KEYS }, at(), 60);
    };

    const before = paneOf('2222222');

    expect(shownText(before.lines)).toEqual([['Binary file changed.', 'dim']]);
    expect(paneOf('3333333')).toEqual(before);
  });
});

describe('filesStatusLines', () => {
  const file = changedFile('a.ts', {
    hunks: [changedHunk({ start: 1, lines: ['+a', '+b'] }), changedHunk({ start: 9, lines: ['+c'] })],
  });

  function statusOf(changes: ChangesRead, window: { scroll: number; viewport: number; state?: Partial<ViewState> }) {
    const { state: overrides, ...position } = window;
    const state = at(overrides);
    const data = { changes, message: undefined, keys: KEYS };

    return filesStatusLines(data, {
      pane: diffPane({ changes, keys: KEYS }, state, 60),
      state,
      width: 70,
      ...position,
    }).map(lineText);
  }

  it('names the selected hunk and the diff rows on screen', () => {
    expect(statusOf(read([file]), { scroll: 1, viewport: 3, state: { hunk: 1 } })).toEqual([
      'hunk 2 of 2   lines 2-4 of 5',
    ]);
  });

  it('leaves the show-more row out of the count', () => {
    const changes = read([addedFile('long.txt', 1240)]);

    expect(statusOf(changes, { scroll: 497, viewport: 4 })).toEqual(['hunk 1 of 1   lines 498-500 of 1241']);
  });

  it('says that a kept branch is shown once the worktree is gone', () => {
    const branch: ChangeSet['source'] = { kind: 'branch', branch: 'factory/T-001' };

    expect(statusOf(read([file], branch), { scroll: 0, viewport: 9 })).toEqual([
      'hunk 1 of 2   lines 1-5 of 5   worktree removed; showing the branch',
    ]);
  });

  it('is empty for a file without hunks', () => {
    expect(statusOf(read([changedFile('a.png', { binary: true, hunks: [] })]), { scroll: 0, viewport: 9 })).toEqual([
      '',
    ]);
  });

  function messageLines(message: FilesTabData['message'], width: number): string[] {
    const changes = read([file]);

    return filesStatusLines(
      { changes, message, keys: KEYS },
      { pane: diffPane({ changes, keys: KEYS }, at(), 60), state: at(), width, scroll: 0, viewport: 9 }
    ).map(lineText);
  }

  it('clips a confirmation to one row', () => {
    expect(
      messageLines({ spans: [span('Sent.', 'green'), span(' The answer appears in Chat.', 'text')], error: false }, 12)
    ).toEqual(['Sent. The an']);
  });

  it('wraps an error onto three rows at most', () => {
    const error = { spans: [span('Not sent: one two three four five six seven', 'red')], error: true };

    expect(messageLines(error, 22)).toEqual(['Not sent: one two', 'three four five six', 'seven']);
    expect(messageLines(error, 12)).toEqual(['Not sent:', 'one two', 'three fou...']);
  });
});
