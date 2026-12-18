import { describe, expect, it, vi } from 'vitest';

import type { RunRecord, TaskState } from '../../../tasks/task-state.js';
import type { DriverHarness } from '../../../testing/driver-harness.js';
import type { TempRepoInput } from '../../../testing/temp-repo.js';

import { ClaudeStubHarness } from '../../../testing/claude-stub-harness.js';
import { processGroupMembers } from '../../../testing/live/process-group-probe.js';
import { Rendezvous } from '../../../testing/rendezvous.js';
import { type TasteRound, TastingWorkflow } from '../../../testing/tasting-workflow.js';
import { INTERRUPTED_NOTE } from '../driver.js';
import { heldMessagesNote, RESUME_FAILURE_REASONS } from './held-messages.js';

const { cook, harness, serve, tasters, tasteRound } = TastingWorkflow;

const MEET_TIMEOUT_MS = 3000;
const NOTED = { turns: [{ text: 'Noted.' }] };

function tastings(task: TaskState): RunRecord[] {
  return task.runs.filter(run => run.stage === 'taste');
}

describe('the personas of one stage', () => {
  it('all start before any ends, on the same commit', async () => {
    const h = harness();
    const task = h.newTask();
    const meeting = new Rendezvous(3, MEET_TIMEOUT_MS);
    const heads: string[] = [];

    const during = async () => {
      heads.push(h.worktreeGit(h.task(task.id), 'rev-parse', 'HEAD'));
      await meeting.arrive();
    };

    h.runner.enqueue(cook(), ...tasteRound({ salt: { during }, heat: { during }, sour: { during } }), serve());

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done' });
    expect(heads).toHaveLength(3);
    expect(new Set(heads).size).toBe(1);
  });

  it('report in list order, whichever ends first', async () => {
    const h = harness();
    const task = h.newTask();
    const othersEnded = new Rendezvous(3, MEET_TIMEOUT_MS);
    const ended: string[] = [];

    const endAs = (taster: string) => () => {
      ended.push(taster);
      void othersEnded.arrive();
    };

    h.runner.enqueue(
      cook(),
      ...tasteRound({
        salt: {
          signals: ['BLOCKED: no salt'],
          during: () => othersEnded.arrive(),
          after: () => ended.push('salt'),
        },
        heat: { signals: ['BLOCKED: no pan'], after: endAs('heat') },
        sour: { after: endAs('sour') },
      })
    );

    const blocked = await h.drive(task.id);

    expect(ended.at(-1)).toBe('salt');
    expect(blocked).toMatchObject({ status: 'blocked' });
    expect(blocked.note).toContain('no salt; no pan');

    const context = blocked.lastFailure?.context ?? '';
    const positions = ['## salt.md', '## heat.md', '## sour.md'].map(heading => context.indexOf(heading));
    expect(positions).not.toContain(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('each receive a message sent while they run', async () => {
    const h = harness();
    const task = h.newTask();
    const meeting = new Rendezvous(3, MEET_TIMEOUT_MS);

    const say = async () => {
      await meeting.arrive();
      h.app.say(task.id, 'Guests are vegan.');
    };

    const during = () => meeting.arrive();
    h.runner.enqueue(cook(), ...tasteRound({ salt: { during: say }, heat: { during }, sour: { during } }), serve());

    const done = await h.drive(task.id);

    expect(done).toMatchObject({ status: 'done' });
    expect(done.pendingFeedback).toBeUndefined();

    const received = h.runner.runs.filter(run => run.messages.flat().includes('Guests are vegan.'));
    const resumedWith = h.runner.runs.filter(run => run.request.firstMessage === 'Guests are vegan.');
    expect(received.length + resumedWith.length).toBe(3);
    expect(new Set([...received, ...resumedWith].map(run => run.sessionId)).size).toBe(3);
  });
});

/** A kitchen whose three tasters share one stage and whose every agent is a process of the stub claude. */
const PROCESS_KITCHEN: TempRepoInput = {
  workflow: {
    stages: [
      {
        name: 'taste',
        description: 'Taste the dish',
        personas: ['salt', 'heat', 'sour'].map(persona => ({ persona })),
      },
      { name: 'plate', description: 'Plate the dish', run: 'true' },
    ],
  },
  personas: ['salt', 'heat', 'sour'].map(name => ({
    name,
    description: `Checks ${name}`,
    prompt: name,
    verdict: true,
  })),
};

function expectGone(pids: readonly number[]): void {
  expect(pids.flatMap(pid => processGroupMembers(pid))).toEqual([]);
}

describe('the processes of one stage', () => {
  it('all end on stop, which pauses the task', async () => {
    const h = ClaudeStubHarness.create(PROCESS_KITCHEN);
    const task = h.newTask();
    const driving = h.drive(task.id);
    const pids = await h.waitForPids(3);

    h.app.stop(task.id);
    const stopped = await driving;

    expectGone(pids);
    expect(stopped).toMatchObject({ status: 'paused', stage: 'taste' });
    expect(stopped.runs).toHaveLength(3);
    expect(stopped.runs.filter(run => run.endedAt === undefined)).toEqual([]);
  });

  it('all finish their turn on pause, then the task is paused', async () => {
    const h = ClaudeStubHarness.create(PROCESS_KITCHEN);
    const task = h.newTask();
    const driving = h.drive(task.id);
    const pids = await h.waitForPids(3);

    h.app.pause(task.id, { source: 'cli' });
    h.release();
    const paused = await driving;

    expect(paused).toMatchObject({ status: 'paused', stage: 'taste' });
    expect(paused.runs.map(run => run.exitCode)).toEqual([0, 0, 0]);
    expect(h.startedPids()).toEqual(pids);
  });

  it('all die when the driver is interrupted, and no other starts', async () => {
    const h = ClaudeStubHarness.create(PROCESS_KITCHEN);
    const task = h.newTask();
    const driver = h.driver();
    const driving = h.drive(task.id, driver);
    const pids = await h.waitForPids(3);

    await driver.interrupt();
    await driving;

    expectGone(pids);
    expect(h.startedPids()).toEqual(pids);
    expect(h.task(task.id)).toMatchObject({ status: 'paused', stage: 'taste', note: INTERRUPTED_NOTE });
    expect(h.task(task.id).runs).toHaveLength(3);
  });

  it('all read a message sent while they run', async () => {
    const h = ClaudeStubHarness.create(PROCESS_KITCHEN);
    const task = h.newTask();
    const driving = h.drive(task.id);
    const pids = await h.waitForPids(3);

    h.app.say(task.id, 'Guests are vegan.');

    await vi.waitFor(
      () => {
        expect(pids.filter(pid => h.stdinOf(pid).includes('Guests are vegan.'))).toEqual(pids);
      },
      { timeout: MEET_TIMEOUT_MS }
    );

    h.release();
    const done = await driving;

    expect(done).toMatchObject({ status: 'done' });
    expect(done.pendingFeedback).toBeUndefined();
  });
});

/** Drives a new task through cook and one round, so it rests at `taste`. */
async function restAtTaste(h: DriverHarness, status: 'blocked' | 'paused'): Promise<TaskState> {
  const task = h.newTask();

  const pause = () => {
    h.append(task.id, { type: 'pause', at: h.at() });
  };

  const round: TasteRound =
    status === 'paused' ? { heat: { during: pause } } : { heat: { signals: ['BLOCKED: no pan'] } };

  h.runner.enqueue(cook(), ...tasteRound(round));
  const rested = await h.drive(task.id);
  expect(rested).toMatchObject({ status, stage: 'taste' });

  return rested;
}

describe('a chat to a task that rests at a stage with several personas', () => {
  it.each(['paused', 'blocked'] as const)('reaches every session of the latest round when %s', async status => {
    const h = harness();
    const rested = await restAtTaste(h, status);
    const sessions = tastings(rested).map(run => run.sessionId);

    h.app.say(rested.id, 'Guests are vegan.');
    h.runner.enqueue(NOTED, NOTED, NOTED);
    const after = await h.drive(rested.id);

    expect(after).toMatchObject({ status, stage: 'taste', note: rested.note });
    expect(after.pendingFeedback).toBeUndefined();
    const chats = h.runner.runs.slice(4).map(run => run.request);
    expect(chats.map(request => request.resumeSessionId)).toEqual(sessions);
    expect(chats.map(request => request.firstMessage)).toEqual(Array(3).fill('Guests are vegan.'));
    expect(tasters(after).slice(3)).toEqual(['salt', 'heat', 'sour']);
    expect(new Set(tastings(after).map(run => run.round))).toEqual(new Set([1]));
  });

  it('holds the text once when a session is missing', async () => {
    const h = harness();
    const rested = await restAtTaste(h, 'blocked');

    const sayMore = () => {
      h.app.say(rested.id, 'And hurry.');
    };

    h.app.say(rested.id, 'Guests are vegan.');
    h.runner.enqueue(NOTED, { turns: [{ text: '', during: sayMore }], resumeFailure: 'session-missing' }, NOTED);
    const after = await h.drive(rested.id);

    expect(after.pendingFeedback).toBe('Guests are vegan.\n\nAnd hurry.');

    expect(after.note).toBe(
      `${rested.note}\n${heldMessagesNote({ stage: 'taste', deliveryFailure: RESUME_FAILURE_REASONS['session-missing'] })}`
    );

    expect(tasters(after)).toHaveLength(6);
  });

  it('holds the text once and names each reason when resumes fail in different ways', async () => {
    const h = harness();
    const rested = await restAtTaste(h, 'blocked');

    h.app.say(rested.id, 'Guests are vegan.');

    h.runner.enqueue(
      { turns: [], resumeFailure: 'session-missing' },
      { turns: [], resumeFailure: 'not-started' },
      { turns: [], resumeFailure: 'not-started' }
    );

    const after = await h.drive(rested.id);

    const deliveryFailure = `${RESUME_FAILURE_REASONS['session-missing']}; ${RESUME_FAILURE_REASONS['not-started']}`;
    expect(after.pendingFeedback).toBe('Guests are vegan.');
    expect(after.note).toBe(`${rested.note}\n${heldMessagesNote({ stage: 'taste', deliveryFailure })}`);
  });

  it('names the persona whose chat failed and still reaches the others', async () => {
    const h = harness();
    const rested = await restAtTaste(h, 'blocked');

    const unplug = () => {
      throw new Error('no such CLI');
    };

    h.app.say(rested.id, 'Guests are vegan.');
    h.runner.enqueue(NOTED, { turns: [{ text: '', during: unplug }] }, NOTED);
    const after = await h.drive(rested.id);

    expect(after.note).toBe(`${rested.note}\nchat failed for heat: no such CLI`);
    expect(after.pendingFeedback).toBeUndefined();

    expect(
      tastings(after)
        .slice(3)
        .map(run => [run.persona, run.exitCode])
    ).toEqual([
      ['salt', 0],
      ['heat', null],
      ['sour', 0],
    ]);
  });
});
