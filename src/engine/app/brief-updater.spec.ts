import fs from 'node:fs';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { Hold } from '../../tasks/task-state.js';

import { AdvancingClockEnv } from '../../testing/advancing-clock-env.js';
import { BriefFixture } from '../../testing/brief-fixture.js';
import { ReleaseHookStore } from '../../testing/release-hook-store.js';
import { buildChat } from '../../views/chat-model.js';
import { RunChatCache } from '../../views/run-chat-cache.js';
import { conversationRuns } from '../tasks/view/task-view.js';

const SSO_BRIEF = '# Add login\n\nSupport SSO.';

interface QueueCase {
  state: string;
  hold: Hold | null;
  blocked: boolean;
}

/** A BriefFixture whose updates end in process.exit, recorded instead of run. */
class InterruptedFixture extends BriefFixture {
  readonly exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);

  constructor() {
    super();

    onTestFinished(() => {
      this.exit.mockRestore();
    });
  }
}

/** A BriefFixture that can send a message in the instant after an update releases its lock. */
class ReleaseFixture extends BriefFixture {
  constructor() {
    super({ store: (paths, env) => new ReleaseHookStore(paths, env) });
  }

  onRelease(hook: (taskId: string) => void): void {
    ReleaseHookStore.of(this.h.store).onFirstRelease(hook);
  }
}

describe('FactoryApp.updateBrief', () => {
  const cases: QueueCase[] = [
    { state: 'queued', hold: null, blocked: false },
    { state: 'waiting', hold: null, blocked: true },
    { state: 'held', hold: { source: 'cli' }, blocked: false },
  ];

  it.each(cases)('updates the brief of a $state task and leaves it queued', async ({ hold, blocked }) => {
    const f = new BriefFixture({ maxParallel: 1 });
    const busy = f.queued('Busy');
    f.h.lock(busy.id);
    const task = f.queued('Add login', { hold, after: blocked ? [busy.id] : [] });
    const stateFile = f.h.repo.paths.stateFile(task.id);
    const before = fs.readFileSync(stateFile, 'utf8');
    f.h.runner.enqueue(BriefFixture.answer('Added SSO.', { files: { 'brief.md': SSO_BRIEF } }));

    await f.talk(task.id, 'Support SSO too.');

    expect(f.h.runner.runs[0]?.request.firstMessage).toContain('Support SSO too.');
    expect(f.brief(task.id)).toBe(SSO_BRIEF);
    expect(fs.readFileSync(stateFile, 'utf8')).toBe(before);
    expect(f.h.app.queue().map(queued => queued.view.task.id)).toContain(task.id);

    expect(f.h.app.getTask(task.id).briefChat).toMatchObject({
      status: 'idle',
      runs: [{ stage: 'brief', exitCode: 0 }],
    });

    expect(f.h.starter).toMatchObject({ started: [], briefUpdates: [task.id] });
  });

  it('runs the agent in the worktree with the rights of the persona', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.runner.enqueue(BriefFixture.answer('Done.'));

    await f.talk(task.id, 'Support SSO too.');

    expect(f.h.runner.runs[0]?.request).toMatchObject({
      cwd: f.h.worktreePath(task),
      systemPrompt: expect.stringContaining('You edit the brief.') as string,
      addDirs: [f.h.repo.paths.taskDir(task.id)],
    });
  });

  it('resumes the session for a second message', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.runner.enqueue(BriefFixture.answer('One.'), BriefFixture.answer('Two.'));

    await f.talk(task.id, 'First.');
    await f.talk(task.id, 'Second.');

    const [first, second] = f.h.runner.runs;
    expect(second?.request).toMatchObject({ resumeSessionId: first?.sessionId, firstMessage: 'Second.' });
    expect(f.chat(task.id).runs).toHaveLength(2);
  });

  it('runs a message sent mid-turn as the next turn', async () => {
    const f = new BriefFixture();
    const task = f.queued();

    f.h.runner.enqueue(
      BriefFixture.answer('One.', {
        during: () => {
          expect(f.h.app.getTask(task.id).briefChat?.status).toBe('updating');
          f.h.app.say(task.id, 'Second.');
        },
      }),
      BriefFixture.answer('Two.')
    );

    await f.talk(task.id, 'First.');

    expect(f.h.runner.runs.map(run => run.messages)).toEqual([[], []]);
    expect(f.h.runner.runs[1]?.request.firstMessage).toBe('Second.');
    expect(f.h.starter.briefUpdates).toEqual([task.id]);
  });

  it('handles a message sent as the lock is released', async () => {
    const f = new ReleaseFixture();
    const task = f.queued();
    f.h.runner.enqueue(BriefFixture.answer('One.'), BriefFixture.answer('Two.'));
    f.h.app.say(task.id, 'First.');

    f.onRelease(taskId => {
      f.h.append(taskId, { type: 'message', text: 'Second.', at: f.h.at() });
    });

    await f.h.app.updateBrief(task.id);

    expect(f.h.runner.runs[1]?.request.firstMessage).toBe('Second.');
    expect(f.h.app.getTask(task.id).briefChat?.status).toBe('idle');
  });

  it('counts a turn that only asks as a success', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const before = f.brief(task.id);
    f.h.runner.enqueue(BriefFixture.answer('Which provider?'));

    await f.talk(task.id, 'Support SSO too.');

    expect(f.h.app.getTask(task.id).briefChat?.status).toBe('idle');
    expect(f.chat(task.id).error).toBeUndefined();
    expect(f.brief(task.id)).toBe(before);
  });

  it('orders messages and replies before and after the start', async () => {
    const f = new BriefFixture();
    const task = f.queued();

    f.h.runner.enqueue(
      BriefFixture.answer('One.', {
        during: async () => {
          await f.laterInstant();
          f.h.app.say(task.id, 'Second.');
          await f.laterInstant();
        },
      }),
      BriefFixture.answer('Two.', { during: () => f.laterInstant() }),
      BriefFixture.answer('Sketched.')
    );

    await f.talk(task.id, 'First.');
    await f.h.drive(task.id);

    const runs = conversationRuns(f.h.app.getTask(task.id));
    const chat = buildChat(f.h.app.inboxEvents(task.id), new RunChatCache(f.h.app).read(task.id, runs));

    expect(chat.map(entry => (entry.kind === 'agent' ? entry.item.text : entry.text))).toEqual([
      'First.',
      'One.',
      'Second.',
      'Two.',
      'Sketched.',
    ]);
  });

  it('runs while every maxParallel slot is taken', async () => {
    const f = new BriefFixture({ maxParallel: 1 });
    f.h.lock(f.queued('Busy').id);
    const task = f.queued();
    f.h.runner.enqueue(BriefFixture.answer('Done.'));

    await f.talk(task.id, 'Support SSO too.');

    expect(f.chat(task.id).runs).toHaveLength(1);
  });

  it('does nothing while another update runs', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.lockBrief(task.id);

    await f.talk(task.id, 'Support SSO too.');

    expect(f.h.runner.runs).toHaveLength(0);
    expect(f.h.starter.briefUpdates).toEqual([]);
  });

  it('keeps the new heading of a task renamed mid-turn', async () => {
    const f = new BriefFixture();
    const task = f.queued();

    f.h.runner.enqueue(
      BriefFixture.answer('Added SSO.', {
        files: { 'brief.md': SSO_BRIEF },
        during: async () => {
          await f.h.app.rename(task.id, 'Add SSO login');
        },
      })
    );

    await f.talk(task.id, 'Support SSO too.');

    expect(f.brief(task.id)).toBe('# Add SSO login\n\nSupport SSO.');
    expect(f.h.task(task.id).title).toBe('Add SSO login');
  });
});

describe('FactoryApp.updateBrief and the start of the task', () => {
  it('starts an eligible task when the update ends', async () => {
    const f = new BriefFixture();
    const task = f.queued();

    f.h.runner.enqueue(
      BriefFixture.answer('Done.', {
        during: () => {
          expect(f.h.app.setHold(task.id, undefined)).toEqual([]);
        },
      })
    );

    await f.talk(task.id, 'Support SSO too.');

    expect(f.h.starter.started).toEqual([task.id]);
  });

  it('waits for a live driver, and leaves the message to it once the task has started', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const driver = f.h.lock(task.id);

    const updating = f.talk(task.id, 'Support SSO too.');
    f.save(task.id, { status: 'running' });
    await updating;
    driver.release();

    expect(f.h.runner.runs).toHaveLength(0);
    expect(f.h.store.isBriefUpdateRunning(task.id)).toBe(false);
    expect(f.h.store.readInbox(task.id, f.h.task(task.id).inboxCursor).events).toHaveLength(1);
  });

  it('starts a driver for a message to a task that left the queue without one', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const driver = f.h.lock(task.id);

    const updating = f.talk(task.id, 'Support SSO too.');
    f.save(task.id, { status: 'blocked' });
    driver.release();
    await updating;

    expect(f.h.starter.started).toEqual([task.id]);
  });

  it('starts no driver for a rename of a task that left the queue', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    await f.h.app.rename(task.id, 'New title');
    f.save(task.id, { status: 'blocked' });

    await f.h.app.updateBrief(task.id);

    expect(f.h.starter.started).toEqual([]);
  });

  it('stops for a pause and leaves the event to the driver', async () => {
    const f = new BriefFixture();
    const task = f.queued();

    f.h.runner.enqueue(
      BriefFixture.answer('One.', {
        during: () => {
          f.h.app.say(task.id, 'Second.');
          f.h.app.pause(task.id, { source: 'cli' });
        },
      })
    );

    await f.talk(task.id, 'First.');

    expect(f.h.runner.runs).toHaveLength(1);
    expect(f.h.starter.started).toEqual([task.id]);
    expect(f.h.task(task.id).inboxCursor).toBe(0);
  });

  it('stops for a cancel', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const cancels: Promise<unknown>[] = [];

    f.h.runner.enqueue(
      BriefFixture.answer('One.', {
        during: () => {
          cancels.push(f.h.app.cancel(task.id, { source: 'cli' }));
        },
      })
    );

    await f.talk(task.id, 'First.');
    await Promise.all(cancels);

    expect(f.chat(task.id).runs).toMatchObject([{ exitCode: 143 }]);
    expect(f.h.store.isBriefUpdateRunning(task.id)).toBe(false);
    expect(f.h.task(task.id).status).toBe('cancelled');
  });

  it('starts no driver for a task whose cancel ended the update', async () => {
    const f = new BriefFixture();
    const task = f.queued();

    f.h.runner.enqueue(
      BriefFixture.answer('One.', {
        during: () => {
          f.h.app.setHold(task.id, undefined);
          f.h.append(task.id, { type: 'cancel', source: 'cli', at: f.h.at() });
        },
      })
    );

    await f.talk(task.id, 'First.');

    expect(f.h.starter.started).toEqual([]);
  });
});

describe('FactoryApp.updateBrief failures', () => {
  it('records a non-zero exit, keeps the task queued and lets it start', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.runner.enqueue({ turns: [{ text: 'Oops.' }], exitCode: 2 }, BriefFixture.answer('Sketched.'));

    await f.talk(task.id, 'Support SSO too.');

    expect(f.h.app.getTask(task.id).briefChat).toMatchObject({
      status: 'failed',
      error: 'the brief agent exited with code 2',
    });

    expect(f.h.task(task.id)).toEqual(task);
    expect((await f.h.drive(task.id)).status).toBe('done');
    expect(f.h.runner.runs[1]?.request.firstMessage).toContain('Support SSO too.');
    expect(f.h.app.getTask(task.id).briefChat?.status).toBe('idle');
  });

  it('records the limit that ended the update', async () => {
    const env = new AdvancingClockEnv();
    const f = new BriefFixture({ env, limits: { run: { maxMinutes: 5 }, task: { maxCostUsd: 1 } } });
    const task = f.queued();

    f.h.runner.enqueue(
      BriefFixture.answer('Thinking.', {
        during: () => {
          env.advance(6 * 60_000);
        },
      })
    );

    await f.talk(task.id, 'Support SSO too.');

    expect(f.h.runner.runs[0]?.request.maxCostUsd).toBeUndefined();

    expect(f.h.app.getTask(task.id).briefChat).toMatchObject({
      status: 'failed',
      error: 'the brief update reached the run limit maxMinutes: 5 (used 6.0 minutes)',
    });
  });

  it('records why the agent could not run', async () => {
    const f = new BriefFixture();
    const task = f.queued();

    await f.talk(task.id, 'Support SSO too.');

    expect(f.chat(task.id)).toMatchObject({
      error: expect.stringContaining('no scripted run left') as string,
      runs: [{ exitCode: null }],
    });

    expect(f.h.task(task.id)).toEqual(task);
  });

  it('interrupts a brief update waiting for a usage reset', async () => {
    const f = new InterruptedFixture();
    const task = f.queued();
    fs.writeFileSync(f.h.repo.paths.usageResetFile('claude'), String(f.h.env.now().getTime() + 3000));

    const updating = f.talk(task.id, 'Support SSO too.');

    await vi.waitFor(() => {
      expect(f.chat(task.id).runs.at(-1)?.note).toContain('usage limit reached');
    });

    process.emit('SIGTERM');
    await updating;

    expect(f.h.runner.runs).toHaveLength(0);
    expect(f.chat(task.id).error).toContain('interrupted');
    expect(f.h.store.isBriefUpdateRunning(task.id)).toBe(false);
  });

  it('records an interrupt and starts nothing', async () => {
    const f = new InterruptedFixture();
    const task = f.queued();

    f.h.runner.enqueue({
      turns: [
        {
          text: 'Working.',
          during: () => {
            f.h.app.setHold(task.id, undefined);
            process.emit('SIGTERM');
          },
        },
      ],
      exitCode: 143,
    });

    await f.talk(task.id, 'Support SSO too.');

    await vi.waitFor(() => {
      expect(f.exit).toHaveBeenCalledWith(130);
    });

    expect(f.h.app.getTask(task.id).briefChat).toMatchObject({
      status: 'failed',
      error: 'the brief update was interrupted before the agent finished',
    });

    expect(f.h.store.isBriefUpdateRunning(task.id)).toBe(false);
    expect(f.h.starter.started).toEqual([]);
  });

  it('reads as failed when the process dies mid-turn', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    const errors: (string | undefined)[] = [];
    f.h.runner.enqueue(BriefFixture.answer('Done.', { during: () => void errors.push(f.chat(task.id).error) }));

    await f.talk(task.id, 'Support SSO too.');

    expect(errors).toEqual(['the brief update was interrupted before the agent finished']);
    expect(f.chat(task.id).error).toBeUndefined();
  });

  it('gives the failed message to the agent again with the next one', async () => {
    const f = new BriefFixture();
    const task = f.queued();
    f.h.runner.enqueue({ turns: [{ text: 'Oops.' }], exitCode: 2 }, BriefFixture.answer('Done.'));

    await f.talk(task.id, 'First.');
    await f.talk(task.id, 'Second.');

    expect(f.h.runner.runs[1]?.request.resumeSessionId).toBeUndefined();
    expect(f.h.runner.runs[1]?.request.firstMessage).toContain('First.\n\nSecond.');
    expect(f.h.app.getTask(task.id).briefChat?.status).toBe('idle');
  });
});
