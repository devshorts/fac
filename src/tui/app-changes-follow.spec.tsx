import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { processEnvironment } from '../env/process.environment.js';
import { ChangedFilesReader } from '../git/changed-files-reader.js';
import { CliGitService } from '../git/cli-git-service.js';
import { ChangeFixtureRepo } from '../testing/change-fixture-repo.js';
import { agentRun, taskView } from '../testing/fake-factory-app.js';
import { ManualTimerScheduler } from '../testing/manual-timer-scheduler.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { CHANGES_POLL_MS, CHANGES_REST_MS } from './dashboard/use-worktree-changes.js';

const RUN = agentRun('001-build', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T11:00:00.000Z' });
/** From the tab bar of a task view just opened: Overview, Chat, Brief, Context, Files. */
const TO_FILES = ['l', 'l', 'l', 'l'];
/** The fixture's commit, read with renames off: a.txt, b.txt, c.txt, d.txt and new.txt. */
const COMMITTED = '5 files';
/** Real git reads take seconds, not the default one, while other specs spawn processes. */
const GIT_READ_TIMEOUT_MS = 10_000;

async function waitForTimer(timers: ManualTimerScheduler): Promise<void> {
  await vi.waitFor(
    () => {
      expect(timers.pendingCount).toBe(1);
    },
    { timeout: GIT_READ_TIMEOUT_MS }
  );
}

/** T-001 runs an agent in a real worktree, which the dashboard, the card and the Files tab read with git. */
class RunningTaskFixture {
  readonly h: TuiHarness;
  readonly repo = new ChangeFixtureRepo();
  private readonly timers = new ManualTimerScheduler();

  constructor() {
    this.h = TuiHarness.create([taskView('T-001', { status: 'running', runs: [RUN] })], {
      size: { columns: 120, rows: 40 },
      appProps: { timers: this.timers },
    });

    const git = new CliGitService(processEnvironment());
    const { worktree, root, branch, baseRef } = this.repo;
    this.h.app.worktreeChanges.mockImplementation(() => git.worktreeChanges(worktree, [baseRef]));

    this.h.app.changeSet.mockImplementation(() =>
      new ChangedFilesReader(git).read({ worktree, repoRoot: root, branch, baseRef, baseBranch: 'main' })
    );
  }

  dispose(): void {
    this.h.dispose();
    this.repo.dispose();
  }

  /** Passes the poll interval, once the read before it has ended. */
  async pollPasses(): Promise<void> {
    await waitForTimer(this.timers);
    this.timers.advance(CHANGES_POLL_MS);
  }

  async start(): Promise<void> {
    await this.h.start();
    await waitForTimer(this.timers);
    this.timers.advance(CHANGES_REST_MS);
    await waitForTimer(this.timers);
  }
}

async function started(): Promise<RunningTaskFixture> {
  const fixture = new RunningTaskFixture();

  onTestFinished(() => {
    fixture.dispose();
  });

  await fixture.start();

  return fixture;
}

describe('a file written while an agent works', () => {
  it('shows on the Changes card without a run ending', async () => {
    const fixture = await started();
    await fixture.h.press(KEYS.enter);
    await fixture.h.waitFor(frame => frame.includes(COMMITTED));

    fixture.repo.write('wip.txt', 'one\ntwo\n');
    await fixture.pollPasses();

    await fixture.h.waitFor(frame => frame.includes('6 files'));
    expect(fixture.h.activeTab()).toBe('Overview');
  });

  it('shows in the detail pane of the dashboard', async () => {
    const fixture = await started();
    await fixture.h.waitFor(frame => frame.includes(COMMITTED));
    expect(fixture.h.frame()).not.toContain('uncommitted');

    fixture.repo.write('wip.txt', 'one\ntwo\n');
    await fixture.pollPasses();

    await fixture.h.waitFor(frame => frame.includes('(* 1 file +2 -0 uncommitted)'));
    expect(fixture.h.selectedTaskId()).toBe('T-001');
  });

  it('shows in the open Files tab, and on the card after it', async () => {
    const fixture = await started();
    await fixture.h.press(KEYS.enter, ...TO_FILES);
    expect(fixture.h.activeTab()).toBe('Files');
    expect(fixture.h.frame()).not.toContain('wip.txt');

    fixture.repo.write('wip.txt', 'one\ntwo\n');
    await fixture.pollPasses();

    await fixture.h.waitFor(frame => frame.includes('wip.txt'));
    await fixture.h.press('h', 'h', 'h', 'h');
    expect(fixture.h.activeTab()).toBe('Overview');
    expect(fixture.h.frame()).toContain('6 files');
  });
});
