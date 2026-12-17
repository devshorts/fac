import { describe, expect, it, onTestFinished } from 'vitest';

import { DriverHarness } from '../testing/driver-harness.js';
import { Rendezvous } from '../testing/rendezvous.js';
import { requiredValue } from '../testing/required-value.js';
import { InboxRunChannel, RunChannelFan } from './driver-run-channel.js';
import { TaskRecord } from './driver-task-record.js';

/** The inbox channel of a new task and a way to send it messages. */
function inbox() {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'ship', description: 'Ship', run: 'true' }] },
    personas: [],
  });

  onTestFinished(() => h.dispose());

  const task = h.newTask();
  const record = new TaskRecord({ store: h.store, paths: h.repo.paths, env: h.env, halted: () => false }, task);
  const source = new InboxRunChannel(h.store, record);

  return {
    h,
    task,
    source,
    say: (...texts: string[]) => {
      for (const text of texts) {
        h.append(task.id, { type: 'message', text, at: h.at() });
      }
    },
    leftovers: () => source.leftovers().map(event => (event.type === 'message' ? event.text : event.type)),
  };
}

describe('InboxRunChannel', () => {
  it('saves the last rename at once and hands no rename to the agent or the driver', () => {
    const { h, task, source: channel } = inbox();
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

/** A fan of two branches over an inbox channel. */
function fanOfTwo() {
  const channel = inbox();
  const fan = new RunChannelFan(channel.source, 2);
  const [first, second] = fan.branches;

  return {
    ...channel,
    fan,
    first: requiredValue(first, 'first branch'),
    second: requiredValue(second, 'second branch'),
  };
}

describe('RunChannelFan', () => {
  it('gives every branch its own copy of each message and keeps none once all took it', () => {
    const { fan, first, second, say, leftovers } = fanOfTwo();
    say('one');

    expect(first.takeMessages()).toEqual(['one']);
    say('two');
    expect(second.takeMessages()).toEqual(['one', 'two']);
    expect(first.takeMessages()).toEqual(['two']);
    expect(first.takeMessages()).toEqual([]);

    fan.settle();
    expect(leftovers()).toEqual([]);
  });

  it('shows every branch the stop of the source', () => {
    const { h, task, first, second } = fanOfTwo();
    h.append(task.id, { type: 'stop', at: h.at() });

    expect([first.control(), second.control()]).toEqual(['stop', 'stop']);
  });

  it('returns what a crashed branch never took, once and before later messages', () => {
    const { fan, source, first, second, say, leftovers } = fanOfTwo();
    say('one', 'two');
    first.takeMessages();
    first.close();
    second.close();
    say('three');

    fan.settle();

    expect(leftovers()).toEqual(['one', 'two', 'three']);
    expect(source.deliveryFailure).toBeUndefined();
  });

  it('gives a closed branch nothing and does not return a message for it', () => {
    const { fan, first, second, say, leftovers } = fanOfTwo();
    first.close();
    first.close();
    say('one');

    expect(first.takeMessages()).toEqual([]);
    expect(second.takeMessages()).toEqual(['one']);

    fan.settle();
    expect(leftovers()).toEqual([]);
  });

  it('returns a message whose late delivery failed in both branches once, with each reason once', () => {
    const { fan, source, first, second, say, leftovers } = fanOfTwo();
    say('one', 'two');
    first.takeMessages();
    second.takeMessages();

    first.returnUndelivered({ texts: ['two'], reason: 'crashed' });
    second.returnUndelivered({ texts: ['one', 'two'], reason: 'no session' });
    fan.settle();

    expect(leftovers()).toEqual(['one', 'two']);
    expect(source.deliveryFailure).toBe('crashed; no session');
  });

  it('tells two messages with the same text apart', () => {
    const { fan, first, second, say, leftovers } = fanOfTwo();
    say('again', 'between', 'again');
    first.takeMessages();
    second.takeMessages();

    first.returnUndelivered({ texts: ['again'], reason: 'crashed' });
    fan.settle();
    expect(leftovers()).toEqual(['again']);
  });

  it('returns both of two messages with the same text', () => {
    const { fan, first, second, say, leftovers } = fanOfTwo();
    say('again', 'between', 'again');
    first.takeMessages();
    second.takeMessages();

    first.returnUndelivered({ texts: ['again', 'again'], reason: 'crashed' });
    fan.settle();
    expect(leftovers()).toEqual(['again', 'again']);
  });

  it('runs one item per branch at once, keeps item order and settles after the last', async () => {
    const { source, say, leftovers } = inbox();
    const meeting = new Rendezvous(2, 1000);
    say('one');

    const taken = await RunChannelFan.runAll(source, ['reader', 'deaf'], async (name, channel) => {
      await meeting.arrive();

      return { name, texts: name === 'reader' ? channel.takeMessages() : [] };
    });

    expect(taken).toEqual([
      { name: 'reader', texts: ['one'] },
      { name: 'deaf', texts: [] },
    ]);

    expect(leftovers()).toEqual(['one']);
  });
});
