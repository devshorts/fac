import { describe, expect, it } from 'vitest';

import { BrainstormFixture } from '../../testing/brainstorm-fixture.js';
import { brainstormNote } from '../../views/brainstorm-text.js';
import { RESUME_FAILURE_REASONS } from '../driver/personas/held-messages.js';
import { BRAINSTORM_WRAP_UP } from './brainstorm-hold.js';

describe('a task created in brainstorm mode', () => {
  it('holds after the stop stage', async () => {
    const f = new BrainstormFixture();

    const held = await f.heldAtCook();

    expect(held).toMatchObject({
      stage: 'cook',
      status: 'brainstorming',
      brainstorm: { held: { next: 'advance', talked: false } },
    });

    expect(f.stagesRun(held)).toEqual(['prep', 'cook']);
  });

  it('holds at the last stage that runs when the stop is skipped', async () => {
    const f = new BrainstormFixture({ cook: { brainstormStop: true, sizes: ['large'] } });
    f.h.runner.enqueue(BrainstormFixture.run('prep', { text: 'SIZE: SMALL' }));

    const held = await f.h.drive(f.newBrainstorm().id);

    expect(held).toMatchObject({ stage: 'prep', status: 'brainstorming' });
    expect(f.stagesRun(held)).toEqual(['prep']);
  });

  it('holds after the first stage without a stop', async () => {
    const f = new BrainstormFixture({ cook: {} });
    f.h.runner.enqueue(BrainstormFixture.run('prep'));

    const held = await f.h.drive(f.newBrainstorm().id);

    expect(held).toMatchObject({ stage: 'prep', status: 'brainstorming' });
  });
});

describe('brainstorm mode turned on during a run', () => {
  it('holds once the current turn is over', async () => {
    const f = new BrainstormFixture();
    const task = f.h.newTask();

    f.h.runner.enqueue(
      BrainstormFixture.run('prep', {
        during: () => {
          f.h.app.setBrainstorm(task.id, true);
        },
      })
    );

    const held = await f.h.drive(task.id);

    expect(held).toMatchObject({ stage: 'prep', status: 'brainstorming' });
    expect(f.stagesRun(held)).toEqual(['prep']);
  });

  it('holds and answers when the toggle and a message arrive after the last turn', async () => {
    const f = new BrainstormFixture();
    const task = f.h.newTask();

    const lateTalk = (): void => {
      f.h.app.setBrainstorm(task.id, true);
      f.h.app.say(task.id, 'Why peel them?');
    };

    f.h.runner.enqueue(
      { ...BrainstormFixture.run('prep'), after: lateTalk },
      { turns: [{ text: 'For the texture.' }] }
    );

    const held = await f.h.drive(task.id);

    expect(held).toMatchObject({ stage: 'prep', status: 'brainstorming' });
    expect(f.h.runner.runs.at(-1)?.request.resumeSessionId).toBe(f.h.runner.runs[0]?.sessionId);
  });
});

describe('talking with the agent of a held task', () => {
  it('answers a message and stays held', async () => {
    const f = new BrainstormFixture();
    const held = await f.heldAtCook();

    const talked = await f.talk(held, 'What about leeks?', { text: 'Leeks work.' });

    expect(talked).toMatchObject({
      stage: 'cook',
      status: 'brainstorming',
      brainstorm: { held: { next: 'advance', talked: true } },
    });

    expect(talked.runs).toHaveLength(3);
    const chat = f.h.runner.runs.at(-1);
    expect(chat?.request.resumeSessionId).toBe(f.h.runner.runs[1]?.sessionId);
    expect(chat?.request.firstMessage).toContain('What about leeks?');
    expect(f.h.taskFile(held.id, talked.runs[2]?.logPath ?? '')).toContain('Leeks work.');
  });

  it('keeps a failed delivery on the hold until the next message', async () => {
    const f = new BrainstormFixture();
    const held = await f.heldAtCook();
    const reason = RESUME_FAILURE_REASONS['session-missing'];

    f.h.runner.enqueue({ resumeFailure: 'session-missing', turns: [{ text: '' }] });
    f.h.app.say(held.id, 'Leeks?');
    const failed = await f.h.drive(held.id);

    expect(failed).toMatchObject({ status: 'brainstorming', brainstorm: { held: { deliveryFailure: reason } } });
    expect(brainstormNote(failed)).toContain(reason);

    const talked = await f.talk(failed, 'Onions?', { text: 'Fine.' });

    expect(talked.status).toBe('brainstorming');
    expect(talked.brainstorm?.held).not.toHaveProperty('deliveryFailure');
  });

  it('keeps the spent task cost limit on the hold', async () => {
    const f = new BrainstormFixture({ limits: { task: { maxCostUsd: 1 } } });
    const held = await f.heldAtCook();
    const reason = 'reached the task limit maxCostUsd: $1.00 (used $2.00)';

    f.h.store.save({ ...held, runs: held.runs.map(run => ({ ...run, costUsd: 1 })) });
    f.h.app.say(held.id, 'Leeks?');
    const failed = await f.h.drive(held.id);

    expect(failed).toMatchObject({ status: 'brainstorming', brainstorm: { held: { deliveryFailure: reason } } });
    expect(brainstormNote(failed)).toContain(reason);
    expect(failed.runs).toHaveLength(2);
  });

  it('keeps a chat that throws on the hold, named by its persona', async () => {
    const f = new BrainstormFixture();
    const held = await f.heldAtCook();
    const reason = 'chef: the agent crashed';

    const crash = (): void => {
      throw new Error('the agent crashed');
    };

    f.h.runner.enqueue({ turns: [{ text: '', during: crash }] });
    f.h.app.say(held.id, 'Leeks?');
    const failed = await f.h.drive(held.id);

    expect(failed).toMatchObject({ status: 'brainstorming', brainstorm: { held: { deliveryFailure: reason } } });
    expect(brainstormNote(failed)).toContain(reason);
  });

  it('keeps a chat that reaches a limit on the hold, named by its persona', async () => {
    const f = new BrainstormFixture({ cook: { brainstormStop: true, limits: { maxCostUsd: 1 } } });
    const held = await f.heldAtCook();
    const reason = 'chef: reached the run limit maxCostUsd: $1.00 (cost of the last run unknown)';

    f.h.runner.enqueue({ turns: [{ text: 'Leeks work.' }], budgetReached: true });
    f.h.app.say(held.id, 'Leeks?');
    const failed = await f.h.drive(held.id);

    expect(failed).toMatchObject({ status: 'brainstorming', brainstorm: { held: { deliveryFailure: reason } } });
    expect(brainstormNote(failed)).toContain(reason);
  });

  it('passes a message with no session on as feedback', async () => {
    const f = new BrainstormFixture();
    const task = f.h.newTask();

    f.h.store.save({
      ...task,
      stage: 'cook',
      status: 'brainstorming',
      brainstorm: { held: { next: 'run', talked: false } },
    });

    f.h.append(task.id, { type: 'message', text: 'Use leeks.', at: f.h.at() });

    const held = await f.h.drive(task.id);

    expect(held).toMatchObject({ status: 'brainstorming', pendingFeedback: 'Use leeks.', runs: [] });

    f.h.runner.enqueue(BrainstormFixture.run('cook'), BrainstormFixture.run('plate'));
    const done = await f.end(held);

    expect(done.status).toBe('done');
    const request = f.h.runner.runs[0]?.request;
    expect(request?.resumeSessionId).toBeUndefined();
    expect(request?.firstMessage).toContain('Use leeks.');
    expect(request?.firstMessage).not.toContain(BRAINSTORM_WRAP_UP);
  });

  it('hands later stages the file revised in the talk', async () => {
    const f = new BrainstormFixture();
    const held = await f.heldAtCook();
    const talked = await f.talk(held, 'Use leeks.', { text: 'Changed it.', files: { 'cook.md': '# leeks' } });
    let seen: string | undefined;

    const readCook = (): void => {
      seen = f.h.taskFile(held.id, 'cook.md');
    };

    f.h.runner.enqueue(
      BrainstormFixture.run('cook', { text: 'Kept what we agreed.', files: { 'cook.md': '# leeks' } }),
      BrainstormFixture.run('plate', { during: readCook })
    );

    const done = await f.end(talked);

    expect(done.status).toBe('done');
    expect(done).not.toHaveProperty('brainstorm');
    expect(seen).toBe('# leeks');
  });
});

describe('ending a brainstorm at a stage with a gate', () => {
  const gated = { cook: { brainstormStop: true, gate: 'human' } } as const;

  it('opens the gate of the stage', async () => {
    const f = new BrainstormFixture(gated);
    const held = await f.heldAtCook();

    const waiting = await f.end(held);

    expect(held.brainstorm).toEqual({ held: { next: 'gate', talked: false } });
    expect(waiting).toMatchObject({ stage: 'cook', status: 'awaiting_gate', note: held.note });
    expect(waiting.runs).toHaveLength(2);
  });

  it('revises first when the person talked', async () => {
    const f = new BrainstormFixture(gated);
    const held = await f.heldAtCook();
    const talked = await f.talk(held, 'Use leeks.', { text: 'I would.' });
    f.h.runner.enqueue(BrainstormFixture.run('cook'));

    const waiting = await f.end(talked);

    expect(waiting).toMatchObject({ stage: 'cook', status: 'awaiting_gate' });
    expect(waiting.runs).toHaveLength(4);
    const revision = f.h.runner.runs.at(-1)?.request;
    expect(revision?.resumeSessionId).toBe(f.h.runner.runs[1]?.sessionId);
    expect(revision?.firstMessage).toContain(BRAINSTORM_WRAP_UP);
    expect(revision?.firstMessage).toContain('Write each of them again, also one that needs no change');
  });
});
