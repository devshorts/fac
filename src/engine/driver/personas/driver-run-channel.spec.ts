import { describe, expect, it } from 'vitest';

import { InboxChannelFixture } from '../../../testing/inbox-channel-fixture.js';

describe('InboxRunChannel', () => {
  it('saves the last rename at once and hands no rename to the agent or the driver', () => {
    const { h, task, source: channel } = new InboxChannelFixture();
    h.append(task.id, { type: 'rename', title: 'One', at: h.at() });
    h.append(task.id, { type: 'message', text: 'Keep it small.', at: h.at() });
    h.append(task.id, { type: 'rename', title: 'Two', at: h.at() });

    const control = channel.control();

    expect(control).toBe('continue');
    expect(h.task(task.id)).toMatchObject({ title: 'Two', inboxCursor: 3 });
    expect(channel.takeMessages()).toEqual(['Keep it small.']);
    expect(channel.leftovers()).toEqual([]);
  });

  it('keeps messages for the driver when the same inbox read finds a pause', () => {
    const inbox = new InboxChannelFixture('running');
    expect(inbox.source.control()).toBe('continue');
    inbox.h.append(inbox.task.id, { type: 'pause', at: inbox.h.at() });
    inbox.say('later');

    expect(inbox.source.takeMessages()).toEqual([]);
    expect(inbox.source.control()).toBe('pause');
    expect(inbox.leftovers()).toEqual(['later']);
  });

  it('saves a brainstorm toggle at once while the task runs', () => {
    const { h, task, source: channel } = new InboxChannelFixture('running');
    h.append(task.id, { type: 'brainstorm', on: true, at: h.at() });

    expect(channel.control()).toBe('continue');

    expect(h.task(task.id)).toMatchObject({ status: 'running', brainstorm: {} });
    expect(channel.leftovers()).toEqual([]);
  });

  it('leaves a brainstorm toggle to the driver while an agent answers at a gate', () => {
    const { h, task, source: channel } = new InboxChannelFixture('awaiting_gate');
    h.append(task.id, { type: 'brainstorm', on: true, at: h.at() });

    expect(channel.control()).toBe('continue');

    expect(h.task(task.id)).not.toHaveProperty('brainstorm');
    expect(channel.leftovers()).toMatchObject([{ type: 'brainstorm', on: true }]);
  });
});
