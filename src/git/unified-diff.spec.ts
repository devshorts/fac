import { describe, expect, it } from 'vitest';

import { parseUnifiedDiff } from './unified-diff.js';

function diff(...lines: string[]): string {
  return `${lines.join('\n')}\n`;
}

const MODIFIED = [
  'diff --git a/src/a.ts b/src/a.ts',
  'index 1111111..2222222 100644',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1,4 +1,5 @@ export function a() {',
  ' one',
  '-two',
  '+TWO',
  '+two and a half',
  ' three',
  ' ',
  '@@ -20 +21 @@',
  '-old',
  '+new',
];

describe('parseUnifiedDiff', () => {
  it('reads a modified file with its hunks, line numbers and counts', () => {
    const [file] = parseUnifiedDiff(diff(...MODIFIED));

    expect(file).toEqual({
      path: 'src/a.ts',
      oldPath: undefined,
      status: 'modified',
      binary: false,
      additions: 3,
      deletions: 2,
      hunks: [
        {
          header: '@@ -1,4 +1,5 @@ export function a() {',
          oldStart: 1,
          oldLines: 4,
          newStart: 1,
          newLines: 5,
          lines: [
            { kind: 'context', text: 'one', oldLine: 1, newLine: 1 },
            { kind: 'del', text: 'two', oldLine: 2, newLine: undefined },
            { kind: 'add', text: 'TWO', oldLine: undefined, newLine: 2 },
            { kind: 'add', text: 'two and a half', oldLine: undefined, newLine: 3 },
            { kind: 'context', text: 'three', oldLine: 3, newLine: 4 },
            { kind: 'context', text: '', oldLine: 4, newLine: 5 },
          ],
        },
        {
          header: '@@ -20 +21 @@',
          oldStart: 20,
          oldLines: 1,
          newStart: 21,
          newLines: 1,
          lines: [
            { kind: 'del', text: 'old', oldLine: 20, newLine: undefined },
            { kind: 'add', text: 'new', oldLine: undefined, newLine: 21 },
          ],
        },
      ],
    });
  });

  it('reads added, deleted and renamed files', () => {
    const files = parseUnifiedDiff(
      diff(
        'diff --git a/new.txt b/new.txt',
        'new file mode 100644',
        'index 0000000..1111111',
        '--- /dev/null',
        '+++ b/new.txt',
        '@@ -0,0 +1 @@',
        '+hello',
        '\\ No newline at end of file',
        'diff --git a/gone.txt b/gone.txt',
        'deleted file mode 100644',
        'index 1111111..0000000',
        '--- a/gone.txt',
        '+++ /dev/null',
        '@@ -1,2 +0,0 @@',
        '-bye',
        '-now',
        'diff --git a/old name.txt b/new name.txt',
        'similarity index 100%',
        'rename from old name.txt',
        'rename to new name.txt'
      )
    );

    expect(
      files.map(({ path, oldPath, status, additions, deletions }) => ({ path, oldPath, status, additions, deletions }))
    ).toEqual([
      { path: 'new.txt', oldPath: undefined, status: 'added', additions: 1, deletions: 0 },
      { path: 'gone.txt', oldPath: undefined, status: 'deleted', additions: 0, deletions: 2 },
      { path: 'new name.txt', oldPath: 'old name.txt', status: 'renamed', additions: 0, deletions: 0 },
    ]);

    expect(files[0]?.hunks[0]?.lines).toHaveLength(1);
    expect(files[2]?.hunks).toEqual([]);
  });

  describe('a file whose type changed', () => {
    const LINK_ADDED = [
      'diff --git a/a b/a',
      'new file mode 120000',
      'index 0000000..2222222',
      '--- /dev/null',
      '+++ b/a',
      '@@ -0,0 +1 @@',
      '+target',
    ];

    it('joins the deletion and the addition git prints into one modified file', () => {
      const files = parseUnifiedDiff(
        diff(
          'diff --git a/a b/a',
          'deleted file mode 100644',
          'index 1111111..0000000',
          '--- a/a',
          '+++ /dev/null',
          '@@ -1,2 +0,0 @@',
          '-one',
          '-two',
          ...LINK_ADDED
        )
      );

      expect(files).toMatchObject([
        { path: 'a', oldPath: undefined, status: 'modified', binary: false, additions: 1, deletions: 2 },
      ]);

      expect(files[0]?.hunks.map(hunk => hunk.header)).toEqual(['@@ -1,2 +0,0 @@', '@@ -0,0 +1 @@']);
    });

    it('is binary without hunks when either side is', () => {
      const files = parseUnifiedDiff(
        diff(
          'diff --git a/a b/a',
          'deleted file mode 100644',
          'index 1111111..0000000',
          'Binary files a/a and /dev/null differ',
          ...LINK_ADDED
        )
      );

      expect(files).toEqual([
        { path: 'a', oldPath: undefined, status: 'modified', binary: true, additions: 0, deletions: 0, hunks: [] },
      ]);
    });
  });

  it('marks a binary file, with no hunks and no line counts', () => {
    const files = parseUnifiedDiff(
      diff(
        'diff --git a/my logo.png b/my logo.png',
        'new file mode 100644',
        'index 0000000..1111111',
        'Binary files /dev/null and b/my logo.png differ'
      )
    );

    expect(files).toEqual([
      { path: 'my logo.png', oldPath: undefined, status: 'added', binary: true, additions: 0, deletions: 0, hunks: [] },
    ]);
  });

  it.each([
    {
      name: 'a tab git adds after a name with spaces',
      lines: [
        'diff --git a/my file.txt b/my file.txt',
        '--- a/my file.txt\t',
        '+++ b/my file.txt\t',
        '@@ -1 +1 @@',
        '-a',
        '+b',
      ],
      expected: 'my file.txt',
    },
    {
      name: 'an empty added file with spaces in its name',
      lines: ['diff --git a/my empty file b/my empty file', 'new file mode 100644', 'index 0000000..e69de29'],
      expected: 'my empty file',
    },
    {
      name: 'a mode change with spaces in the name',
      lines: ['diff --git a/bin/run me b/bin/run me', 'old mode 100644', 'new mode 100755'],
      expected: 'bin/run me',
    },
    {
      name: 'a directory named b',
      lines: ['diff --git a/b/x.ts b/b/x.ts', '--- a/b/x.ts', '+++ b/b/x.ts', '@@ -1 +1 @@', '-a', '+b'],
      expected: 'b/x.ts',
    },
    {
      name: 'an empty file in a directory named b',
      lines: ['diff --git a/b/empty b/b/empty', 'new file mode 100644', 'index 0000000..e69de29'],
      expected: 'b/empty',
    },
    {
      name: 'a quoted name',
      lines: [
        'diff --git "a/say \\"hi\\"\\t\\001" "b/say \\"hi\\"\\t\\001"',
        '--- "a/say \\"hi\\"\\t\\001"',
        '+++ "b/say \\"hi\\"\\t\\001"',
        '@@ -1 +1 @@',
        '-a',
        '+b',
      ],
      expected: 'say "hi"\t\u0001',
    },
    {
      name: 'a quoted rename',
      lines: ['diff --git a/x "b/a\\tb"', 'similarity index 100%', 'rename from x', 'rename to "a\\tb"'],
      expected: 'a\tb',
    },
  ])('reads the path of $name', ({ lines, expected }) => {
    expect(parseUnifiedDiff(diff(...lines)).map(file => file.path)).toEqual([expected]);
  });

  it('keeps the files after a section it cannot read', () => {
    const files = parseUnifiedDiff(diff('diff --git a/odd b/odd', 'index 1111111..2222222', ...MODIFIED));

    expect(files.map(file => file.path)).toEqual(['src/a.ts']);
  });

  it('reads removed and added lines that look like file markers as lines of the hunk', () => {
    const [file] = parseUnifiedDiff(
      diff('diff --git a/q.sql b/q.sql', '--- a/q.sql', '+++ b/q.sql', '@@ -1 +1 @@', '--- old note', '+++ new note')
    );

    expect(file?.hunks[0]?.lines.map(line => line.text)).toEqual(['-- old note', '++ new note']);
  });

  it('reads nothing from an empty diff', () => {
    expect(parseUnifiedDiff('')).toEqual([]);
  });
});
