import { setImmediate } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import type { StageRunChannel } from './driver-run-channel.js';

import { InboxChannelFixture } from '../../../testing/inbox-channel-fixture.js';
import { Rendezvous } from '../../../testing/rendezvous.js';
import { requiredValue } from '../../../testing/required-value.js';
import { RunChannelFan } from './driver-run-channel-fan.js';

interface OpenRun {
  readonly channel: StageRunChannel;
  readonly end: () => void;
}

/** A fan of two runs over an inbox channel; each run goes on until the test ends it. */
function fanOfTwo() {
  const inbox = new InboxChannelFixture();
  const runs: OpenRun[] = [];

  const settled = RunChannelFan.runAll(
    inbox.source,
    ['first', 'second'],
    (_name, channel) =>
      new Promise<void>(resolve => {
        runs.push({ channel, end: resolve });
      })
  );

  const first = requiredValue(runs[0], 'first run');
  const second = requiredValue(runs[1], 'second run');

  return {
    inbox,
    first: first.channel,
    second: second.channel,
    /** Resolves once the fan has closed the first branch. */
    endFirst: async () => {
      first.end();
      await setImmediate();
    },
    /** Resolves once the fan has settled. */
    endAll: async () => {
      first.end();
      second.end();
      await settled;
    },
  };
}

describe('RunChannelFan', () => {
  it('gives every branch its own copy of each message and keeps none once all took it', async () => {
    const { inbox, first, second, endAll } = fanOfTwo();
    inbox.say('one');

    expect(first.takeMessages()).toEqual(['one']);
    inbox.say('two');
    expect(second.takeMessages()).toEqual(['one', 'two']);
    expect(first.takeMessages()).toEqual(['two']);
    expect(first.takeMessages()).toEqual([]);

    await endAll();
    expect(inbox.leftovers()).toEqual([]);
  });

  it('returns a queued message when a pause reaches the second branch before delivery', async () => {
    const { inbox, first, second, endAll } = fanOfTwo();
    inbox.say('one');
    expect(first.takeMessages()).toEqual(['one']);
    inbox.h.append(inbox.task.id, { type: 'pause', at: inbox.h.at() });

    expect(second.takeMessages()).toEqual([]);
    await endAll();
    expect(inbox.leftovers()).toEqual(['one']);
  });

  it('shows every branch the stop of the source', async () => {
    const { inbox, first, second, endAll } = fanOfTwo();
    inbox.h.append(inbox.task.id, { type: 'stop', at: inbox.h.at() });

    expect([first.control(), second.control()]).toEqual(['stop', 'stop']);

    await endAll();
  });

  it('returns what a crashed branch never took, once and before later messages', async () => {
    const { inbox, first, endAll } = fanOfTwo();
    inbox.say('one', 'two');
    first.takeMessages();

    const ended = endAll();
    inbox.say('three');
    await ended;

    expect(inbox.leftovers()).toEqual(['one', 'two', 'three']);
    expect(inbox.source.deliveryFailure).toBeUndefined();
  });

  it('gives a closed branch nothing and does not return a message for it', async () => {
    const { inbox, first, second, endFirst, endAll } = fanOfTwo();
    await endFirst();
    inbox.say('one');

    expect(first.takeMessages()).toEqual([]);
    expect(second.takeMessages()).toEqual(['one']);

    await endAll();
    expect(inbox.leftovers()).toEqual([]);
  });

  it('returns a message whose late delivery failed in both branches once, with each reason once', async () => {
    const { inbox, first, second, endAll } = fanOfTwo();
    inbox.say('one', 'two');
    first.takeMessages();
    second.takeMessages();

    first.returnUndelivered({ texts: ['two'], reason: 'crashed' });
    second.returnUndelivered({ texts: ['one', 'two'], reason: 'no session' });
    await endAll();

    expect(inbox.leftovers()).toEqual(['one', 'two']);
    expect(inbox.source.deliveryFailure).toBe('crashed; no session');
  });

  it('tells two messages with the same text apart', async () => {
    const { inbox, first, second, endAll } = fanOfTwo();
    inbox.say('again', 'between', 'again');
    first.takeMessages();
    second.takeMessages();

    first.returnUndelivered({ texts: ['again'], reason: 'crashed' });
    await endAll();

    expect(inbox.leftovers()).toEqual(['again']);
  });

  it('returns both of two messages with the same text', async () => {
    const { inbox, first, second, endAll } = fanOfTwo();
    inbox.say('again', 'between', 'again');
    first.takeMessages();
    second.takeMessages();

    first.returnUndelivered({ texts: ['again', 'again'], reason: 'crashed' });
    await endAll();

    expect(inbox.leftovers()).toEqual(['again', 'again']);
  });

  it('runs one item per branch at once, keeps item order and settles after the last', async () => {
    const inbox = new InboxChannelFixture();
    const meeting = new Rendezvous(2, 1000);
    inbox.say('one');

    const taken = await RunChannelFan.runAll(inbox.source, ['reader', 'deaf'], async (name, channel) => {
      await meeting.arrive();

      return { name, texts: name === 'reader' ? channel.takeMessages() : [] };
    });

    expect(taken).toEqual([
      { name: 'reader', texts: ['one'] },
      { name: 'deaf', texts: [] },
    ]);

    expect(inbox.leftovers()).toEqual(['one']);
  });
});
