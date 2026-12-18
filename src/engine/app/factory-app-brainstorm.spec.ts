import { describe, expect, it } from 'vitest';

import type { TaskState } from '../../tasks/task-state.js';

import { BrainstormFixture } from '../../testing/brainstorm-fixture.js';
import { FactoryError } from '../errors.js';

/** A task whose prep run is over, saved with `patch`. */
async function started(f: BrainstormFixture, patch: Partial<TaskState>): Promise<TaskState> {
  const task = f.h.newTask();

  f.h.runner.enqueue(
    BrainstormFixture.run('prep', {
      during: () => {
        f.h.app.pause(task.id, { source: 'cli' });
      },
    })
  );

  const paused = await f.h.drive(task.id);
  f.h.store.save({ ...paused, ...patch });
  f.h.starter.started.length = 0;

  return f.h.task(task.id);
}

describe('FactoryApp.setBrainstorm', () => {
  it('turns the mode of a queued task on and off, in place and without a driver', () => {
    const f = new BrainstormFixture();
    const task = f.h.newTask();

    f.h.app.setBrainstorm(task.id, true);

    expect(f.h.task(task.id)).toMatchObject({
      status: 'ready',
      queueRank: task.queueRank,
      brainstorm: { untilStop: true },
    });

    f.h.app.setBrainstorm(task.id, false);

    expect(f.h.task(task.id)).not.toHaveProperty('brainstorm');
    expect(f.h.task(task.id).queueRank).toBe(task.queueRank);
    expect(f.h.starter.started).toEqual([]);
  });

  it('leaves a toggle to the driver that has just taken a queued task', () => {
    const f = new BrainstormFixture();
    const task = f.h.newTask();
    f.h.lock(task.id);

    f.h.app.setBrainstorm(task.id, true);

    expect(f.h.app.inboxEvents(task.id)).toMatchObject([{ type: 'brainstorm', on: true }]);
    expect(f.h.starter.started).toEqual([]);
  });

  it('holds a task at its gate, and opens the gate again', async () => {
    const f = new BrainstormFixture();
    const task = await started(f, { status: 'awaiting_gate', note: 'Approve it' });

    f.h.app.setBrainstorm(task.id, true);

    expect(f.h.starter.started).toEqual([task.id]);
    const held = await f.h.drive(task.id);
    expect(held).toMatchObject({ status: 'brainstorming', brainstorm: { held: { next: 'gate', talked: false } } });
    expect(await f.end(held)).toMatchObject({ status: 'awaiting_gate', note: 'Approve it' });
  });

  it('records the mode of a paused task, which then holds after its next run', async () => {
    const f = new BrainstormFixture();
    const task = await started(f, {});
    f.h.app.setBrainstorm(task.id, true);

    expect(await f.h.drive(task.id)).toMatchObject({ status: 'paused', brainstorm: {} });

    f.h.runner.enqueue(BrainstormFixture.run('prep'));
    f.h.app.resume(task.id);

    expect(await f.h.drive(task.id)).toMatchObject({ stage: 'prep', status: 'brainstorming' });
  });

  it.each([
    { on: true, start: 'Cannot brainstorm T-001' },
    { on: false, start: 'Cannot end the brainstorm of T-001' },
  ])('refuses finished and unknown tasks with on $on', ({ on, start }) => {
    const f = new BrainstormFixture();
    const task = f.h.newTask();

    for (const status of ['done', 'cancelled', 'split'] as const) {
      f.h.setStatus(task.id, status);

      expect(() => {
        f.h.app.setBrainstorm(task.id, on);
      }).toThrow(
        `${start}: it is ${status} (allowed when ready or running or awaiting_gate or awaiting_tasks or brainstorming ` +
          'or paused or blocked or failed). See `fac status T-001`.'
      );
    }

    expect(() => {
      f.h.app.setBrainstorm('T-099', on);
    }).toThrow('No task T-099');

    expect(f.h.app.inboxEvents(task.id)).toEqual([]);
    expect(f.h.starter.started).toEqual([]);
  });

  it('refuses to turn off a mode that is off', () => {
    const f = new BrainstormFixture();
    const task = f.h.newTask();

    expect(() => {
      f.h.app.setBrainstorm(task.id, false);
    }).toThrow('T-001 is not in brainstorm mode. Turn it on with `fac brainstorm T-001`.');
  });
});

describe('a held task', () => {
  it('needs the person', async () => {
    const f = new BrainstormFixture();
    const held = await f.heldAtCook();

    expect(f.h.app.getTask(held.id)).toMatchObject({ needsYou: true, canTalk: true, stale: false });
  });

  it('refuses approve, reply, resume and pause', async () => {
    const f = new BrainstormFixture();
    const { id } = await f.heldAtCook();
    const before = f.h.app.inboxEvents(id);

    const refused = [
      () => {
        f.h.app.approve(id, 'cli');
      },
      () => {
        f.h.app.reply(id, 'No', 'cli');
      },
      () => {
        f.h.app.resume(id);
      },
      () => {
        f.h.app.pause(id, { source: 'cli' });
      },
    ];

    refused.forEach(action => {
      expect(action).toThrow(FactoryError);
    });

    expect(f.h.app.inboxEvents(id)).toEqual(before);
  });

  it('refuses a message when no agent has a session at its stage, and says how to go on', () => {
    const f = new BrainstormFixture();
    const task = f.h.newTask();
    f.h.store.save({ ...task, status: 'brainstorming', brainstorm: { held: { next: 'run', talked: false } } });

    expect(() => {
      f.h.app.say(task.id, 'Why?');
    }).toThrow(
      'Nothing would hear this: T-001 is brainstorming and no agent has a session at stage prep. Go on with ' +
        '`fac brainstorm T-001 --off`.'
    );
  });

  it('frees its slot', async () => {
    const f = new BrainstormFixture({ maxParallel: 1 });
    const first = f.newBrainstorm();
    const lock = f.h.lock(first.id);
    const second = f.h.app.newTask({ title: 'Second', brief: '', after: [] });
    lock.release();
    f.h.runner.enqueue(BrainstormFixture.run('prep'), BrainstormFixture.run('cook'));

    const { task } = await f.h.driveApp(first.id);

    expect(second.started).toBe(false);
    expect(task.status).toBe('brainstorming');
    expect(f.h.starter.started).toEqual([second.task.id]);
  });
});
