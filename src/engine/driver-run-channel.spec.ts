import { describe, expect, it } from 'vitest';

import { InboxChannelFixture } from '../testing/inbox-channel-fixture.js';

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
});
