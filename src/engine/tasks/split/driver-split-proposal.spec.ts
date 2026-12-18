import { describe, expect, it } from 'vitest';

import { SplitFixture } from '../../../testing/split-fixture.js';

const { proposal, sketch } = SplitFixture;

const STORE = { key: 'store' };
const PAGE = { key: 'page', dependsOn: ['store'] };
const CYCLE = [{ key: 'store', dependsOn: ['page'] }, PAGE];
const CYCLE_REASON = 'split.json is invalid: tasks: the dependencies form a cycle: store -> page -> store';

const PROPOSAL_NOTE =
  'Approve or reply to continue past "sketch". Proposes 2 tasks: Add store, Add page. ' +
  'fac split T-001 creates them; approving builds the task whole';

describe('a stage with proposesSplit', { timeout: 60_000 }, () => {
  it('stops at its gate with a proposed split although the agent needs no person, and creates nothing', async () => {
    const f = new SplitFixture();
    const task = f.h.newTask();
    f.h.runner.enqueue(proposal(STORE, PAGE));

    const waiting = await f.h.drive(task.id);

    expect(waiting).toMatchObject({
      status: 'awaiting_gate',
      stage: 'sketch',
      note: PROPOSAL_NOTE,
      gateHeldByFac: true,
    });

    expect(f.ids()).toEqual([task.id]);
  });

  it('keeps its if-needed gate without a proposed split', async () => {
    const f = new SplitFixture();
    const task = f.h.newTask();
    f.h.runner.enqueue(proposal());

    expect(await f.h.drive(task.id)).toMatchObject({ stage: 'make' });
  });

  it('keeps the note about the markdown files when the agent also asks for a person', async () => {
    const f = new SplitFixture();
    const task = f.h.newTask();
    const files = { 'sketch.md': 'A sketch.', ...SplitFixture.splitFiles([STORE, PAGE]) };
    f.h.runner.enqueue({ turns: [{ text: 'NEEDS_HUMAN: YES', files }] });

    const { note } = await f.h.drive(task.id);

    expect(note).toContain('read sketch.md in the task folder. Proposes 2 tasks:');
  });

  it('builds the task whole on approve', async () => {
    const f = new SplitFixture();
    const { id } = await f.propose(f.h.newTask(), STORE, PAGE);

    f.h.app.approve(id, 'cli');
    const made = await f.h.drive(id);

    expect(made).toMatchObject({ stage: 'make', status: 'awaiting_gate' });
    expect(f.ids()).toEqual([id]);
  });

  it('runs again on a reply, with the old split gone', async () => {
    const f = new SplitFixture();
    const { id } = await f.propose(f.h.newTask(), STORE, PAGE);
    const seen: (string | undefined)[] = [];
    const run = sketch();

    f.h.runner.enqueue({
      ...run,
      turns: run.turns.map(turn => ({
        ...turn,
        during: () => {
          seen.push(f.h.taskFile(id, 'split.json'));
        },
      })),
    });

    f.h.app.reply(id, 'Keep it one task.', 'cli');
    const made = await f.h.drive(id);

    expect(seen).toEqual([undefined]);
    expect(made).toMatchObject({ stage: 'make' });
    expect(f.ids()).toEqual([id]);
  });

  it('sends an invalid split back to the same session once, with the problem', async () => {
    const f = new SplitFixture();
    const task = f.h.newTask();
    f.h.runner.enqueue(proposal(...CYCLE), proposal(STORE, PAGE));

    const waiting = await f.h.drive(task.id);

    expect(waiting).toMatchObject({ status: 'awaiting_gate', note: PROPOSAL_NOTE });
    const [first, second] = f.h.runner.runs;
    expect(second?.request.resumeSessionId).toBe(first?.sessionId);
    expect(second?.request.firstMessage).toContain(CYCLE_REASON);
  });

  it('repeats a reply with the problem when the revised split is invalid', async () => {
    const f = new SplitFixture();
    const { id } = await f.propose(f.h.newTask(), STORE, PAGE);
    f.h.runner.enqueue(proposal(...CYCLE), proposal(STORE, PAGE));

    f.h.app.reply(id, 'Put the page first.', 'cli');
    await f.h.drive(id);

    const message = f.h.runner.runs.at(-1)?.request.firstMessage;
    expect(message).toContain('Put the page first.');
    expect(message).toContain(CYCLE_REASON);
  });

  it('goes on without a split when the second run drops it', async () => {
    const f = new SplitFixture();
    const task = f.h.newTask();
    f.h.runner.enqueue(proposal(...CYCLE), proposal());

    expect(await f.h.drive(task.id)).toMatchObject({ stage: 'make' });
  });

  it('blocks with the problem when the split is still invalid', async () => {
    const f = new SplitFixture();
    const task = f.h.newTask();
    f.h.runner.enqueue(proposal(...CYCLE), proposal(...CYCLE));

    const blocked = await f.h.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'sketch', note: CYCLE_REASON });
    expect(f.h.runner.remaining).toBe(0);
  });

  it('pauses instead of running again when a pause came in', async () => {
    const f = new SplitFixture();
    const task = f.h.newTask();
    const run = proposal(...CYCLE);

    f.h.runner.enqueue({
      ...run,
      turns: run.turns.map(turn => ({
        ...turn,
        during: () => {
          f.h.append(task.id, { type: 'pause', at: f.h.at(), source: 'cli' });
        },
      })),
    });

    expect(await f.h.drive(task.id)).toMatchObject({ status: 'paused', stage: 'sketch' });
    expect(f.h.runner.runs).toHaveLength(1);
  });
});
