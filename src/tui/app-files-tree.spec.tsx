import { describe, expect, it, onTestFinished } from 'vitest';

import type { TerminalSize } from './screen-layout.js';

import { changedFile, changedHunk, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { taskView } from '../testing/fake-factory-app.js';
import { customKeys } from '../testing/key-overrides.js';
import { KEYS, TuiHarness, type TuiHarnessOptions } from '../testing/tui-harness.js';

const WIDE: TerminalSize = { columns: 120, rows: 30 };
/** From the tab bar of a task view just opened: Overview, Chat, Brief, Context, Files. */
const TO_FILES = ['l', 'l', 'l', 'l'];

const LONG_HUNK = changedHunk({ start: 1, lines: Array.from({ length: 40 }, (_, index) => `+line ${index}`) });

const CHANGES = sampleChangeSet([
  changedFile('lib/one.ts', { hunks: [LONG_HUNK] }),
  changedFile('src/a/two.ts'),
  changedFile('src/b/three.ts'),
]);

/** The Files tab with its list focused, on lib/one.ts. */
async function openFiles(options: TuiHarnessOptions = {}, changes = CHANGES): Promise<TuiHarness> {
  const h = TuiHarness.create([taskView('T-001', { status: 'running' })], { size: WIDE, ...options });

  onTestFinished(() => {
    h.dispose();
  });

  h.app.changeSet.mockResolvedValue(changes);
  await h.start();
  await h.press(KEYS.enter, ...TO_FILES, KEYS.down);

  return h;
}

/** The rows of the tree under the summary: the cursor mark, the marks and the label, with the counts of files cut. */
function tree(h: TuiHarness): string[] {
  const rows = h.frame().split('\n');
  const top = rows.findIndex(row => /files? (\+|matching)/.test(row));

  return rows
    .slice(top + 1)
    .map(row => row.split('\u2502')[1] ?? '')
    .map(row =>
      row
        .replace(/ +\+\d+ +-\d+ *$/, '')
        .trim()
        .replace(/^> +/, '> ')
    )
    .filter(row => row.length > 0);
}

const FULL_TREE = [
  '\u25be lib/',
  '> M   one.ts',
  '\u25be src/',
  '\u25be   a/',
  'M     two.ts',
  '\u25be   b/',
  'M     three.ts',
];

describe('folders of the Files tree', () => {
  it('moves the cursor over folders and files, and keeps the diff while it is on a folder', async () => {
    const h = await openFiles();
    expect(tree(h)).toEqual(FULL_TREE);

    await h.press('j');
    expect(tree(h)).toContain('> \u25be src/');
    expect(h.frame()).toContain('lib/one.ts  modified');
    await h.press(KEYS.down);
    expect(tree(h)).toContain('> \u25be   a/');
    await h.press('j');
    expect(tree(h)).toContain('> M     two.ts');
    expect(h.frame()).toContain('src/a/two.ts  modified');

    await h.press('k', 'k', KEYS.up, KEYS.up);
    expect(tree(h)).toContain('> \u25be lib/');
    expect(h.tabCue()).toBe('panel');
    await h.press(KEYS.up);
    expect(h.tabCue()).toBe('tabs');
  });

  it('collapses and expands the folder with space and leaves the diff where it was', async () => {
    const h = await openFiles();
    await h.press(KEYS.right, 'j', 'j', KEYS.esc, 'j');
    const position = /lines 3-\d+ of \d+/.exec(h.frame())?.[0];
    expect(position).toBeDefined();

    await h.press(' ');
    expect(tree(h)).toEqual(['\u25be lib/', 'M   one.ts', expect.stringMatching(/^> \u25b8 src\/ +2 files$/)]);
    expect(h.frame()).toContain('lib/one.ts  modified');
    expect(h.frame()).toContain(position);

    await h.press(' ');
    expect(tree(h)).toEqual(FULL_TREE.map(row => row.replace('> M', 'M').replace('\u25be src/', '> \u25be src/')));
    expect(h.frame()).toContain(position);
  });

  it('opens a collapsed folder with right, then steps into it, and opens no diff', async () => {
    const h = await openFiles();
    await h.press('j', ' ', KEYS.right);
    expect(tree(h)).toContain('> \u25be src/');

    await h.press(KEYS.enter);

    expect(tree(h)).toContain('> \u25be   a/');
    expect(h.footerRow()).toContain('pick file');
  });

  it('says why space does nothing on a file and during a search', async () => {
    const h = await openFiles();

    await h.press(' ');
    expect(h.statusRow()).toContain('Select a folder to collapse it.');

    await h.press('/', 't', 'w', 'o', KEYS.enter, 'k', ' ');
    expect(h.statusRow()).toContain('Clear the search first (press esc): it shows every match.');
    expect(tree(h)).toContain('M   two.ts');
  });

  it('selects a folder with a click and does not collapse it', async () => {
    const h = await openFiles();

    await h.click(h.cellOf('src/'));

    expect(tree(h)).toContain('> \u25be src/');
    expect(tree(h)).toHaveLength(FULL_TREE.length);
    expect(h.frame()).toContain('lib/one.ts  modified');
  });
});

describe('search of the Files tree', () => {
  it('shows a match in a collapsed folder, and esc brings the tree back with the folder collapsed', async () => {
    const h = await openFiles();
    await h.press('j', ' ', '/');
    expect(h.statusRow()).toMatch(/^\/ .*\(enter to keep, esc to clear\)/);

    await h.press('t', 'w', 'o');
    expect(h.statusRow()).toMatch(/^\/ two/);
    expect(h.frame()).toContain('1 of 3 files matching "two"');
    expect(tree(h)).toEqual(['\u25be src/a/', '> M   two.ts']);
    expect(h.frame()).toContain('src/a/two.ts  modified');

    await h.press(KEYS.esc);
    expect(h.statusRow()).not.toContain('esc to clear');
    expect(tree(h)).toEqual(['\u25be lib/', 'M   one.ts', expect.stringMatching(/^> \u25b8 src\/ +2 files$/)]);
    expect(h.tabCue()).toBe('panel');
  });

  it('keeps the search on enter; esc then clears it, and a second esc focuses the tab bar', async () => {
    const h = await openFiles();

    await h.press('/');
    await h.pressRapidly('t', 'w', 'o', KEYS.enter);
    expect(tree(h)).toEqual(['\u25be src/a/', '> M   two.ts']);
    expect(h.footerRow()).toContain('esc clear search');

    await h.press('k');
    expect(tree(h)).toContain('> \u25be src/a/');
    await h.press('/');
    expect(h.statusRow()).toMatch(/^\/ two/);
    await h.press(KEYS.enter, KEYS.esc);
    expect(tree(h)).toHaveLength(FULL_TREE.length);
    expect(h.tabCue()).toBe('panel');
    expect(h.footerRow()).toContain('esc back to tabs');

    await h.press(KEYS.esc);
    expect(h.tabCue()).toBe('tabs');
  });

  it('names the text when nothing matches, and esc brings the selection back', async () => {
    const h = await openFiles();

    await h.press('/');
    await h.type('zebra');
    expect(h.frame()).toContain('0 of 3 files matching "zebra"');
    expect(h.frame()).toContain('No file matches "zebra".');
    expect(h.frame()).toContain('lib/one.ts  modified');

    await h.press(KEYS.esc);
    expect(tree(h)).toEqual(FULL_TREE);
  });

  it('leaves the task list unfiltered', async () => {
    const h = await openFiles();

    await h.press('/', 't', 'w', 'o', KEYS.enter, KEYS.esc, KEYS.esc, KEYS.esc);

    expect(h.frame()).toContain('T-001');
    expect(h.frame()).not.toContain('matching');
  });

  it('starts with no search and nothing collapsed when the task opens again', async () => {
    const h = await openFiles();
    await h.press('j', ' ', '/', 'o', KEYS.enter, KEYS.esc, KEYS.esc, KEYS.esc);

    await h.press(KEYS.enter, ...TO_FILES, KEYS.down);

    expect(tree(h)).toEqual(FULL_TREE);
  });

  it('works with remapped keys', async () => {
    const keyBindings = customKeys({ files: { search: ['F'], 'toggle-folder': ['C'], 'nav-back': ['Q'] } });
    const h = await openFiles({ appProps: { keyBindings } });

    await h.press('j', 'C');
    expect(tree(h)).toHaveLength(3);
    await h.press('F', 't', 'w', 'o', KEYS.enter, 'C');

    expect(h.statusRow()).toContain('Clear the search first (press Q)');
  });
});

describe('keys of the Files tree', () => {
  it('names every key but the last in the footer at 80 columns', async () => {
    const h = await openFiles({ size: { columns: 80, rows: 24 } });

    expect(h.footerRow()).toContain('up/down pick file  right read diff  space fold  / find  m ask  esc back to tabs');
  });
});
