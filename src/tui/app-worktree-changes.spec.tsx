import { describe, expect, it, onTestFinished } from 'vitest';

import type { WorktreeChanges } from '../git/git-service.js';

import { GitError } from '../git/git-error.js';
import { taskView } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';

const TWO_FILES: WorktreeChanges = {
  committed: [
    { path: 'src/engine/a.ts', insertions: 10, deletions: 2 },
    { path: 'README.md', insertions: 1, deletions: 0 },
  ],
  uncommitted: [{ path: 'src/engine/a.ts', insertions: 5, deletions: 0 }],
};

/** The Overview of a task at a gate, whose changes `read` returns. */
async function openOverview(read: () => Promise<WorktreeChanges | undefined>): Promise<TuiHarness> {
  const h = TuiHarness.create([taskView('T-001', { status: 'awaiting_gate' })]);
  h.app.worktreeChanges.mockImplementation(read);

  onTestFinished(() => {
    h.dispose();
  });

  await h.start();
  await h.press(KEYS.enter);

  return h;
}

describe('the Changes card', () => {
  it('shows changes without blocking keys', async () => {
    let finish: (changes: WorktreeChanges) => void = () => undefined;

    const h = await openOverview(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );

    expect(h.frame()).toContain('Reading changes...');

    await h.press(KEYS.right);
    expect(h.activeTab()).toBe('Chat');
    await h.press(KEYS.left);
    finish(TWO_FILES);

    await h.waitFor(frame => frame.includes('2 files  +16 -2'));
    expect(h.frame()).toMatch(/src\/engine {2}1 file {2}\+15 -2/);
  });

  it.each([
    { text: 'No changes yet.', read: () => Promise.resolve({ committed: [], uncommitted: [] }) },
    { text: 'The worktree is gone.', read: () => Promise.resolve(undefined) },
    { text: 'Could not read the changes.', read: () => Promise.reject(new GitError(['diff'], 'bad')) },
  ])('says "$text"', async ({ text, read }) => {
    const h = await openOverview(read);

    await h.waitFor(frame => frame.includes(text));
    expect(h.frame()).toContain('Stage times');
  });

  it('reads again from Overview with u', async () => {
    let changes: WorktreeChanges = { committed: [], uncommitted: [] };
    const h = await openOverview(() => Promise.resolve(changes));
    await h.waitFor(frame => frame.includes('No changes yet.'));

    changes = TWO_FILES;
    await h.press(KEYS.down, 'u');

    await h.waitFor(frame => frame.includes('2 files  +16 -2'));
    expect(h.frame()).not.toContain('No changes yet.');
  });

  it.each([
    { name: 'W removes it', keys: ['W'] },
    { name: 'x cancels the task', keys: ['x', 'x'] },
  ])('says that the worktree is gone after $name', async ({ keys }) => {
    let changes: undefined | WorktreeChanges = TWO_FILES;
    const h = await openOverview(() => Promise.resolve(changes));
    await h.waitFor(frame => frame.includes('2 files  +16 -2'));

    changes = undefined;
    await h.press(KEYS.down, ...keys);

    await h.waitFor(frame => frame.includes('The worktree is gone.'));
    expect(h.frame()).not.toContain('2 files');
  });
});
