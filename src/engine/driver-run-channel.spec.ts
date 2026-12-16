import { describe, expect, it, onTestFinished } from 'vitest';

import { DriverHarness } from '../testing/driver-harness.js';
import { InboxRunChannel } from './driver-run-channel.js';
import { TaskRecord } from './driver-task-record.js';

describe('InboxRunChannel', () => {
  it('saves the last rename at once and hands no rename to the agent or the driver', () => {
    const h = DriverHarness.create({
      workflow: { stages: [{ name: 'ship', description: 'Ship', run: 'true' }] },
      personas: [],
    });

    onTestFinished(() => {
      h.dispose();
    });

    const task = h.newTask();
    const record = new TaskRecord({ store: h.store, paths: h.repo.paths, env: h.env, halted: () => false }, task);
    const channel = new InboxRunChannel(h.store, record);
    h.append(task.id, { type: 'rename', title: 'One', at: h.at() });
    h.append(task.id, { type: 'message', text: 'Keep it small.', at: h.at() });
    h.append(task.id, { type: 'rename', title: 'Two', at: h.at() });

    const control = channel.control();

    expect(control).toBe('continue');
    expect(h.task(task.id)).toMatchObject({ title: 'Two', inboxCursor: 3 });
    expect(channel.takeMessages()).toEqual(['Keep it small.']);
    expect(channel.leftovers()).toEqual([]);
  });
});
