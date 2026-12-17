import { afterEach, describe, expect, it } from 'vitest';

import type { ChangeSet } from '../git/change-set.js';
import type { TaskStatus } from '../tasks/task-state.js';
import type { TerminalSize } from './screen-layout.js';

import { FactoryError } from '../engine/errors.js';
import { GitError } from '../git/git-error.js';
import { changedFile, changedHunk, longChangedFile, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { taskView } from '../testing/fake-factory-app.js';
import { HeldReads } from '../testing/held-reads.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { PALETTE } from '../views/palette.js';

const WIDE: TerminalSize = { columns: 120, rows: 30 };
const NARROW: TerminalSize = { columns: 80, rows: 24 };
/** From the tab bar of a task view just opened: Overview, Chat, Brief, Context, Files. */
const TO_FILES = ['l', 'l', 'l', 'l'];

const TWO_HUNKS = changedFile('src/app.ts', {
  commit: 'both',
  hunks: [
    changedHunk({ start: 1, lines: ['+first', ' one', ' two'], context: 'alpha' }),
    changedHunk({
      start: 40,
      lines: Array.from({ length: 30 }, (_, index) => `+beta ${index}`),
      commit: 'uncommitted',
      context: 'beta',
    }),
  ],
});

const OTHER = changedFile('src/other.ts', { hunks: [changedHunk({ start: 7, lines: ['-gone'] })] });
const CHANGES = sampleChangeSet([TWO_HUNKS, OTHER]);

const harnesses: TuiHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach(h => {
    h.dispose();
  });
});

interface Opening {
  readonly changes?: ChangeSet;
  /** Takes every read of the changes in place of `changes`. */
  readonly reads?: HeldReads<ChangeSet>;
  readonly status?: TaskStatus;
  readonly size?: TerminalSize;
  readonly pollMs?: number;
}

/** The Files tab of T-001 with its list focused. */
async function openFiles({
  changes = CHANGES,
  reads,
  status = 'running',
  size = WIDE,
  pollMs,
}: Opening = {}): Promise<TuiHarness> {
  const h = TuiHarness.create([taskView('T-001', { status }), taskView('T-002', { status: 'paused' })], {
    size,
    appProps: { pollMs },
  });

  harnesses.push(h);
  h.app.changeSet.mockImplementation(taskId => reads?.start(taskId) ?? Promise.resolve(changes));
  await h.start();
  await h.press(KEYS.enter, ...TO_FILES, KEYS.down);
  expect(h.activeTab()).toBe('Files');

  return h;
}

/** Leaves the focused file list of T-001 and opens the one of T-002. */
async function openFilesOfNextTask(h: TuiHarness): Promise<void> {
  await h.press(KEYS.esc, KEYS.esc, KEYS.down, KEYS.enter, ...TO_FILES, KEYS.down);
  expect(h.activeTab()).toBe('Files');
}

/** The text of the hunk header whose rows carry the selection bar. */
function selectedHunkHeader(h: TuiHarness): string | undefined {
  return h
    .frame()
    .split('\n')
    .find(row => /\| +@@/.test(row));
}

describe('Files tab', () => {
  it('shows the summary, the files and the diff of the first one', async () => {
    const h = await openFiles();

    expect(h.frame()).toContain('2 files +31 -1, 1 uncommitted');
    expect(h.frame()).toMatch(/^\S +src\/ /m);
    expect(h.frame()).toMatch(/> \* M {3}app\.ts +\+31 -0/);
    expect(h.frame()).toContain('src/app.ts  modified, committed + uncommitted');
    expect(selectedHunkHeader(h)).toContain('alpha');
    expect(h.frame()).toContain('beta  * uncommitted');

    expect(h.footerRow().trimEnd()).toBe(
      'up/down pick file  right/enter read diff  m ask  u refresh  esc back to tabs'
    );

    expect(h.styledFrame().styleOf('+first')?.fg).toBe(PALETTE.green);
  });

  it('runs git when the tab opens, on u and on reopening, not on every key', async () => {
    const h = await openFiles();
    expect(h.app.changeSet).toHaveBeenCalledTimes(1);

    await h.press(KEYS.right, ']', '[', KEYS.down);
    expect(h.app.changeSet).toHaveBeenCalledTimes(1);

    await h.press('u');
    expect(h.app.changeSet).toHaveBeenCalledTimes(2);

    await h.press(KEYS.esc, KEYS.esc, 'h', 'l');
    expect(h.activeTab()).toBe('Files');
    expect(h.app.changeSet).toHaveBeenCalledTimes(3);
  });

  it('runs git again when a poll finds that HEAD moved', async () => {
    const h = await openFiles({ pollMs: 20 });
    h.app.changeSet.mockResolvedValue(sampleChangeSet([OTHER]));
    expect(h.app.changeSet).toHaveBeenCalledTimes(1);

    h.app.worktreeHead.mockReturnValue('def456');
    await h.waitFor(frame => frame.includes('1 file +0 -1'));

    expect(h.app.changeSet).toHaveBeenCalledTimes(2);
  });

  it('does not ask git for HEAD on every key', async () => {
    const h = await openFiles();

    await h.press(KEYS.right, KEYS.down, KEYS.down, ']');

    expect(h.app.worktreeHead).toHaveBeenCalledTimes(1);
  });

  it('keeps the file selected when a reload adds a file and a directory before it', async () => {
    const h = await openFiles();

    h.app.changeSet.mockResolvedValue(
      sampleChangeSet([changedFile('lib/new.ts'), changedFile('src/aaa.ts'), TWO_HUNKS, OTHER])
    );

    await h.press('u');

    expect(h.frame()).toContain('lib/');
    expect(h.frame()).toContain('aaa.ts');
    expect(h.frame()).toMatch(/> \* M {3}app\.ts/);
    expect(h.frame()).toContain('src/app.ts  modified, committed + uncommitted');
  });

  it('moves from file to file past the directories', async () => {
    const h = await openFiles({
      changes: sampleChangeSet(['lib/one.ts', 'src/a/two.ts', 'src/b/three.ts'].map(path => changedFile(path))),
    });

    expect(h.frame()).toContain('lib/one.ts  modified');

    await h.press('j');
    expect(h.frame()).toContain('src/a/two.ts  modified');
    await h.press(KEYS.down);
    expect(h.frame()).toContain('src/b/three.ts  modified');
    await h.press('k');
    expect(h.frame()).toContain('src/a/two.ts  modified');
    await h.press(KEYS.up);
    expect(h.frame()).toContain('lib/one.ts  modified');
    expect(h.tabCue()).toBe('panel');

    await h.press(KEYS.up);
    expect(h.tabCue()).toBe('tabs');
  });

  it('focuses the list and keeps the file on a click on a directory', async () => {
    const h = await openFiles();
    const firstFile = h.cellOf('> * M   app.ts');
    const directory = { x: firstFile.x, y: firstFile.y - 1 };
    expect(h.frame().split('\n')[directory.y]?.slice(directory.x)).toMatch(/^ {6}src\/ /);

    await h.press('j', KEYS.right);
    expect(h.frame()).toContain('src/other.ts  modified');
    expect(h.footerRow()).toContain('esc back to files');

    await h.click(directory);

    expect(h.footerRow()).toContain('pick file');
    expect(h.frame()).toContain('src/other.ts  modified');
  });

  it('picks files, reads the diff and steps back with esc', async () => {
    const h = await openFiles();

    await h.press('j');
    expect(h.frame()).toContain('src/other.ts  modified, committed');
    await h.press('k', KEYS.enter);
    expect(h.footerRow().trimEnd()).toBe('up/down scroll  [/] hunk  e show more  m ask  esc back to files');

    await h.press(']');
    expect(selectedHunkHeader(h)).toContain('beta');
    expect(h.frame()).toContain('hunk 2 of 2   lines 5-');
    await h.press('[');
    expect(h.frame()).toContain('hunk 1 of 2   lines 1-');

    await h.press(KEYS.esc, KEYS.esc);
    expect(h.tabCue()).toBe('tabs');
  });

  it('shows 500 more lines of a long diff with e, keeping the scroll', async () => {
    const h = await openFiles({ changes: sampleChangeSet([longChangedFile()]) });
    await h.press(KEYS.right, ']');
    const firstRow = /lines (\d+)-/.exec(h.frame())?.[1];
    expect(h.frame()).toContain('Showing 500 of 1241 lines. e shows 500 more.');
    expect(h.frame()).toContain('+tail 12');
    expect(h.frame()).not.toContain('+tail 13');

    await h.press('e');

    expect(h.frame()).toContain('+tail 13');
    expect(h.frame()).not.toContain('Showing 500 of');
    expect(h.frame()).toContain(`lines ${firstRow}-`);
  });

  it('stacks the panes below 100 columns, the list over eight diff rows', async () => {
    const h = await openFiles({ size: NARROW });

    expect(h.cellOf('src/app.ts  modified').y).toBeGreaterThan(h.cellOf('> * M   app.ts').y);
    expect(h.frame()).toContain('hunk 1 of 2   lines 1-8 of 35');
    expect(h.frame().split('\n')).toHaveLength(NARROW.rows);

    await h.press('m');
    expect(h.frame()).toContain('hunk 1 of 2   lines 1-4 of 35');
    expect(h.frame().split('\n')).toHaveLength(NARROW.rows);
  });

  it.each<{ name: string; changes: ChangeSet; texts: string[] }>([
    {
      name: 'no changes',
      changes: sampleChangeSet([]),
      texts: ['0 files', 'No changes yet.', 'The branch and worktree match origin/main.'],
    },
    {
      name: 'a cleaned task whose branch is gone',
      changes: sampleChangeSet([], { kind: 'gone' }),
      texts: ['No changes to show.', 'The worktree was cleaned up and the branch is gone.'],
    },
    {
      name: 'a binary file',
      changes: sampleChangeSet([changedFile('a.png', { binary: true, hunks: [], status: 'added' })]),
      texts: ['bin', 'Binary file changed.'],
    },
    {
      name: 'a kept branch',
      changes: sampleChangeSet([OTHER], { kind: 'branch', branch: 'factory/T-001' }),
      texts: ['worktree removed; showing the branch'],
    },
  ])('shows $name', async ({ changes, texts }) => {
    const h = await openFiles({ changes });

    texts.forEach(text => {
      expect(h.frame()).toContain(text);
    });
  });

  it('shows a git failure and retries with u', async () => {
    const h = await openFiles();

    h.app.changeSet.mockRejectedValueOnce(new GitError(['diff'], 'fatal: bad object abc\n'));

    await h.press('u');
    expect(h.frame()).toContain('Could not read the changes.');
    expect(h.frame()).toContain('fatal: bad object abc');
    await h.press('u');
    expect(h.frame()).toContain('src/app.ts');
  });

  it('scrolls the diff with the wheel and selects files and hunks with a click', async () => {
    const h = await openFiles();
    const diff = h.cellOf('+first');

    await h.wheel('down', diff);
    expect(h.frame()).toContain('lines 4-');
    await h.wheel('up', diff);
    await h.click(h.cellOf('+beta 3'));
    expect(selectedHunkHeader(h)).toContain('beta');
    expect(h.footerRow()).toContain('esc back to files');

    await h.click(h.cellOf('other.ts'));
    expect(h.frame()).toContain('src/other.ts  modified, committed');
    expect(h.footerRow()).toContain('pick file');
  });

  it('keeps one terminal row per diff row when a line holds wide characters', async () => {
    const file = changedFile('src/wide.ts', {
      hunks: [
        changedHunk({ start: 1, lines: [`+${'\u6F22'.repeat(200)}`, '+after'], context: 'alpha' }),
        changedHunk({ start: 40, lines: ['+second'], context: 'beta' }),
      ],
    });

    const h = await openFiles({ changes: sampleChangeSet([file]) });
    expect(h.frame().split('\n')).toHaveLength(WIDE.rows);
    expect(h.cellOf('+after').y).toBe(h.cellOf('+\u6F22').y + 1);

    await h.click(h.cellOf('+second'));

    expect(selectedHunkHeader(h)).toContain('beta');
  });

  it('keeps the task keys working in the list and the diff', async () => {
    const h = await openFiles();

    await h.press(KEYS.right, 'p');

    expect(h.app.pause).toHaveBeenCalledWith('T-001', { source: 'tui' });
  });

  it('does not list the tasks for keys that only change the screen', async () => {
    const h = await openFiles({ changes: sampleChangeSet([longChangedFile()]) });
    h.app.listTasks.mockClear();

    await h.press(KEYS.right, ']', 'e', '[', KEYS.down, 'u', 'm', KEYS.esc);

    expect(h.app.listTasks).not.toHaveBeenCalled();
  });
});

describe('reading the changes in the background', () => {
  const READING = 'Reading the changes...';

  it('says in both cards that it reads the changes, and takes keys meanwhile', async () => {
    const h = await openFiles({ reads: new HeldReads() });
    expect(h.frame().split(READING)).toHaveLength(3);
    expect(h.styledFrame().styleOf(READING)?.fg).toBe(PALETTE.dim);
    expect(h.tabCue()).toBe('panel');

    await h.press(KEYS.esc);

    expect(h.tabCue()).toBe('tabs');
  });

  it('keeps the diff, the selection and the draft on screen while it reads the same task again', async () => {
    const reads = new HeldReads<ChangeSet>();
    const h = await openFiles({ reads, pollMs: 20 });
    reads.finish(0, CHANGES);
    await h.waitFor(frame => frame.includes('2 files'));
    await h.press(KEYS.right, ']', 'm');
    await h.type('why so many betas?');
    const position = /hunk 2 of 2 {3}lines \d+-\d+/.exec(h.frame())?.[0];
    expect(position).toBeDefined();

    h.app.worktreeHead.mockReturnValue('def456');
    await reads.waitForStarted(['T-001', 'T-001']);
    await h.waitForReload();
    expect(h.frame()).toContain('> why so many betas?');
    expect(h.frame()).toContain(position);
    expect(h.frame()).not.toContain(READING);

    reads.finish(1, sampleChangeSet([TWO_HUNKS, OTHER, changedFile('src/third.ts')]));
    await h.waitFor(frame => frame.includes('3 files'));
    expect(h.frame()).toContain('> why so many betas?');
    expect(h.frame()).toContain(position);
    expect(selectedHunkHeader(h)).toContain('beta');
  });

  it('keeps the newer changes when an older read of the same task finishes last', async () => {
    const reads = new HeldReads<ChangeSet>();
    const h = await openFiles({ reads });
    await h.press('u');
    expect(reads.taskIds).toEqual(['T-001', 'T-001']);

    reads.finish(1, sampleChangeSet([OTHER]));
    await h.waitFor(frame => frame.includes('1 file +0 -1'));
    reads.finish(0, CHANGES);
    await h.press(KEYS.down);

    expect(h.frame()).toContain('1 file +0 -1');
  });

  it.each([
    {
      name: 'finishes',
      settle: (reads: HeldReads<ChangeSet>) => {
        reads.finish(0, CHANGES);
      },
    },
    {
      name: 'fails',
      settle: (reads: HeldReads<ChangeSet>) => {
        reads.fail(0, new Error('no space left'));
      },
    },
  ])("keeps the shown task's changes when a read of the task left behind $name", async ({ settle }) => {
    const reads = new HeldReads<ChangeSet>();
    const h = await openFiles({ reads });
    await openFilesOfNextTask(h);
    expect(reads.taskIds).toEqual(['T-001', 'T-002']);

    reads.finish(1, sampleChangeSet([OTHER]));
    await h.waitFor(frame => frame.includes('1 file +0 -1'));
    const status = h.statusRow();
    settle(reads);
    await h.press(KEYS.down);

    expect(h.frame()).toContain('1 file +0 -1');
    expect(h.statusRow()).toBe(status);
  });

  it("never shows one task's changes under another while they are read", async () => {
    const reads = new HeldReads<ChangeSet>();
    const h = await openFiles({ reads });
    reads.finish(0, CHANGES);
    await h.waitFor(frame => frame.includes('2 files'));

    await openFilesOfNextTask(h);

    expect(h.frame()).toContain(READING);
    expect(h.frame()).not.toContain('app.ts');
  });

  it('shows an error that is not from git or fac on the status line', async () => {
    const reads = new HeldReads<ChangeSet>();
    const h = await openFiles({ reads });

    reads.fail(0, new Error('no space left'));

    await h.waitFor(frame => frame.includes('Could not read the changes.'));
    expect(h.statusRow()).toContain('no space left');
  });
});

describe('Files message input', () => {
  const CONTEXT = 'src/app.ts (committed + uncommitted) lines';

  it('names the selected hunk and sends the message with its lines', async () => {
    const h = await openFiles({ status: 'paused' });
    await h.press(KEYS.right, ']', 'm');
    expect(h.frame()).toContain(`To planner: ${CONTEXT} 40-69`);
    expect(h.frame()).toContain('type a question about these lines');
    expect(h.footerRow().trimEnd()).toBe('enter send  esc leave input');

    await h.type('why so many betas?');
    await h.press(KEYS.enter);

    expect(h.app.say).toHaveBeenCalledWith('T-001', `${CONTEXT} 40-69: why so many betas?`);
    expect(h.frame()).toContain('Sent. The answer appears in Chat.  "why so many betas?"');
    expect(h.frame()).toContain('type a question about these lines');
    expect(h.styledFrame().styleOf('Sent.')?.fg).toBe(PALETTE.green);
  });

  it('keeps the confirmation until the next key in the list or the diff', async () => {
    const h = await openFiles({ status: 'paused' });
    await h.press('m');
    await h.type('hello there');
    await h.press(KEYS.enter, KEYS.esc);
    expect(h.frame()).toContain('Sent. The answer appears in Chat.');

    await h.press('j');

    expect(h.frame()).not.toContain('Sent. The answer');
    expect(h.frame()).toContain('hunk 1 of 1');
  });

  it('takes letters as text and leaves the draft on esc, per task', async () => {
    const h = await openFiles();
    await h.press('m');
    await h.type('jump?');
    expect(h.frame()).toContain('> jump?');
    expect(h.app.pause).not.toHaveBeenCalled();

    await h.press(KEYS.up, KEYS.tab, KEYS.esc);
    expect(h.frame()).not.toContain('jump?');
    await h.press('j');
    expect(h.frame()).toContain('src/other.ts  modified, committed');

    await h.press('m');
    expect(h.frame()).toContain('> jump?');
    await h.press(KEYS.esc, KEYS.esc, KEYS.esc, KEYS.down, KEYS.enter, ...TO_FILES, KEYS.down, 'm');
    expect(h.frame()).not.toContain('jump?');
  });

  it('keeps the draft and shows why when nothing heard the message', async () => {
    const h = await openFiles({ status: 'blocked' });

    h.app.say.mockImplementation(() => {
      throw new FactoryError(
        'Nothing would hear this: T-001 is blocked with no running driver and no agent session at stage merge. Use `fac resume T-001` first.'
      );
    });

    await h.press('m');
    await h.type('is rank ever undefined?');
    await h.press(KEYS.enter);

    expect(h.frame()).toContain('Not sent: Nothing would hear this: T-001 is blocked');
    expect(h.frame()).toContain('fac resume T-001');
    expect(h.styledFrame().styleOf('Not sent:')?.fg).toBe(PALETTE.red);
    expect(h.frame()).toContain('> is rank ever undefined?');
    expect(h.app.resume).not.toHaveBeenCalled();
    expect(h.frame().split('\n')).toHaveLength(WIDE.rows);
  });

  it('clears the draft of a queued message when the task does not resume', async () => {
    const h = await openFiles({ status: 'blocked' });

    h.app.resume.mockImplementation(() => {
      throw new FactoryError('the driver did not start');
    });

    await h.press('m');
    await h.type('is rank ever undefined?');
    await h.press(KEYS.enter);

    expect(h.app.say).toHaveBeenCalledTimes(1);
    expect(h.frame()).toContain('Sent to T-001, but it did not resume: the driver did not start');
    expect(h.styledFrame().styleOf('Sent to T-001')?.fg).toBe(PALETTE.red);
    expect(h.frame()).not.toContain('Not sent');
    expect(h.frame()).not.toContain('> is rank ever undefined?');
  });

  it.each([
    { name: 'sent', say: () => 'stage' as const },
    {
      name: 'not sent',
      say: () => {
        throw new FactoryError('driver refused');
      },
    },
  ])('lists the tasks again once a message is $name', async ({ say }) => {
    const h = await openFiles();
    h.app.say.mockImplementation(say);
    await h.press('m');
    await h.type('why?');
    h.app.listTasks.mockClear();

    await h.press(KEYS.enter);

    expect(h.app.listTasks).toHaveBeenCalledTimes(1);
  });

  it('creates a follow-up task from a done task', async () => {
    const h = TuiHarness.create([taskView('T-001', { status: 'done' })], { size: WIDE });
    harnesses.push(h);
    h.app.changeSet.mockResolvedValue(sampleChangeSet([OTHER], { kind: 'branch', branch: 'factory/T-001' }));
    await h.start();
    await h.press('A', KEYS.enter, ...TO_FILES, KEYS.down, 'm');
    expect(h.frame()).toContain('New follow-up task: src/other.ts (committed) lines 7-7');

    await h.type('put it back');
    await h.press(KEYS.enter);

    expect(h.app.newTask).toHaveBeenCalledWith({
      title: 'Follow up on src/other.ts (T-001)',
      brief: 'src/other.ts (committed) lines 7-7:\n\nput it back',
      after: [],
    });

    expect(h.frame()).toContain('Created T-002; queued until a slot is free.  Follow up on src/other.ts');
  });

  it('m says so when no file is selected', async () => {
    const h = await openFiles({ changes: sampleChangeSet([]) });

    await h.press('m');

    expect(h.statusRow()).toContain('No file selected.');
    expect(h.footerRow()).toContain('pick file');
  });

  it('a click on the list closes the input and keeps the draft', async () => {
    const h = await openFiles();
    await h.press('m');
    await h.type('half a thought');

    await h.click(h.cellOf('other.ts'));
    expect(h.frame()).not.toContain('half a thought');
    await h.press('m');

    expect(h.frame()).toContain('> half a thought');
  });
});
