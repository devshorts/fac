import { describe, expect, it } from 'vitest';

import { summarizeDirectories } from './change-directories.js';

function change(path: string, insertions: number, deletions = 0) {
  return { path, insertions, deletions };
}

describe('summarizeDirectories', () => {
  it('counts a file changed on both sides once, with the lines of both', () => {
    const summary = summarizeDirectories({
      committed: [change('src/tui/app.tsx', 10, 2)],
      uncommitted: [change('src/tui/app.tsx', 3, 1), change('src/tui/card.tsx', 1)],
    });

    expect(summary).toEqual({
      totals: { files: 2, insertions: 14, deletions: 3 },
      directories: [{ directory: 'src/tui', files: 2, insertions: 14, deletions: 3 }],
    });
  });

  it('groups by the first two directories, most changed lines first, ties by name', () => {
    const { directories } = summarizeDirectories({
      committed: [
        change('README.md', 1, 1),
        change('src/a.ts', 4),
        change('src/tui/text/wrap.ts', 2, 7),
        change('src/cli/b.ts', 2),
        change('docs/c.md', 5),
      ],
      uncommitted: [],
    });

    expect(directories.map(({ directory }) => directory)).toEqual(['src/tui', 'docs', 'src', '.', 'src/cli']);
  });

  it('has no directories without changes', () => {
    expect(summarizeDirectories({ committed: [], uncommitted: [] })).toEqual({
      totals: { files: 0, insertions: 0, deletions: 0 },
      directories: [],
    });
  });
});
