import { describe, expect, it } from 'vitest';

import type { RunRecord, TaskState } from '../../../tasks/task-state.js';
import type { DriverHarness } from '../../../testing/driver-harness.js';
import type { RecordedRun } from '../../../testing/fake-runner.js';

import { type TasteOptions, type TasteRound, TastingWorkflow } from '../../../testing/tasting-workflow.js';

const { cook, failedTask, gateFile, harness, serve, taste, tasters, tasteRound, waitingTask } = TastingWorkflow;

const NO_HUMAN: TasteOptions = { signals: ['NEEDS_HUMAN: NO'] };
const YES_HUMAN: TasteOptions = { signals: ['NEEDS_HUMAN: YES'] };
const BLAND_NO: TasteOptions = { signals: ['BLAND: NO'] };
const BLAND_YES: TasteOptions = { signals: ['BLAND: YES'] };
const NOTED = { turns: [{ text: 'Noted.' }] };
const NOT_WHEN_SMALL = { sizes: ['medium' as const, 'large' as const] };
const SKIP_IF_NOT_BLAND = { skipUnless: { stage: 'taste', signal: 'BLAND' } };

function tastings(task: TaskState): RunRecord[] {
  return task.runs.filter(run => run.stage === 'taste');
}

function sessions(runs: readonly Pick<RunRecord, 'sessionId'>[]): (string | undefined)[] {
  return runs.map(run => run.sessionId);
}

function resumed(runs: readonly RecordedRun[]): (string | undefined)[] {
  return runs.map(run => run.request.resumeSessionId);
}

/**
 * Drives a task to the start of its second round, which leaves sour out: in the first, salt made the task small and heat
 * crashed. The stage must take sour for medium and large tasks only.
 */
async function secondRoundWithoutSour(
  h: DriverHarness,
  first: Pick<TasteRound, 'salt' | 'sour'> = {}
): Promise<string> {
  const { id } = await failedTask(h, {
    salt: { ...first.salt, signals: ['SIZE: SMALL', ...(first.salt?.signals ?? [])] },
    heat: { exitCode: 2 },
    sour: first.sour,
  });

  h.app.resume(id);

  return id;
}

/** Replies at the `taste` gate of a task that salt made small, stops the reply's round, and resumes the task. */
async function resumedReply(h: DriverHarness): Promise<string> {
  const { id } = await waitingTask(h, { salt: { signals: ['SIZE: SMALL'] } });

  const stop = () => {
    h.append(id, { type: 'stop', at: h.at() });
  };

  h.app.reply(id, 'Less of everything.', 'cli');
  h.runner.enqueue(...tasteRound({ salt: { during: stop } }));
  await h.drive(id);
  h.app.resume(id);

  return id;
}

describe('the gate of a stage with several personas', () => {
  it('waits once, after every persona passed, and approve continues', async () => {
    const h = harness({ taste: { gate: 'human' } });

    const waiting = await waitingTask(h);

    expect(waiting).toMatchObject({ status: 'awaiting_gate', stage: 'taste' });
    expect(tasters(waiting)).toEqual(['salt', 'heat', 'sour']);

    h.app.approve(waiting.id, 'cli');
    h.runner.enqueue(serve());
    const done = await h.drive(waiting.id);

    expect(done.status).toBe('done');
    expect(done.runs.map(run => run.stage)).toEqual(['cook', 'taste', 'taste', 'taste', 'plate', 'serve']);
  });

  it('moves on from if-needed when every persona reported NO', async () => {
    const h = harness({ taste: { gate: 'if-needed' } });
    const task = h.newTask();
    h.runner.enqueue(cook(), ...tasteRound({ salt: NO_HUMAN, heat: NO_HUMAN, sour: NO_HUMAN }), serve());

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(h.taskFile(task.id, 'gate.json')).toBeUndefined();
  });

  it.each([
    { name: 'reported YES', heat: YES_HUMAN },
    { name: 'gave no signal', heat: {} },
  ])('waits at if-needed when one persona $name', async ({ heat }) => {
    const h = harness({ taste: { gate: 'if-needed' } });

    const waiting = await waitingTask(h, { salt: NO_HUMAN, heat, sour: NO_HUMAN });

    expect(waiting).toMatchObject({ status: 'awaiting_gate', stage: 'taste' });
  });
});

describe('the gate files of a stage with several personas', () => {
  it('names only its own gate file to each persona', async () => {
    const h = harness({ taste: { gate: 'human' } });

    await waitingTask(h);

    const named = h.runner.runs.slice(1).map(run => [...new Set(run.request.firstMessage.match(/gate\.[a-z.]*json/g))]);
    expect(named).toEqual([['gate.salt.json'], ['gate.heat.json'], ['gate.sour.json']]);
  });

  it('merges the questions of every persona into gate.json', async () => {
    const h = harness({ taste: { gate: 'human' } });

    const waiting = await waitingTask(h, {
      salt: { gate: gateFile('salt', ['amount']) },
      heat: { gate: gateFile('heat', ['amount', 'pan']) },
      sour: { gate: gateFile('sour', []) },
    });

    const gate = h.app.gateQuestions(waiting.id);
    expect(gate.questions.map(question => question.id)).toEqual(['amount', 'amount-2', 'pan']);
    expect(gate.mergedFrom).toEqual(['salt', 'heat', 'sour']);
    expect(waiting.note).toBe('Approve or reply to continue past "taste"');
  });

  it('notes a persona without usable questions unless it needs no human, and keeps the usable ones', async () => {
    const h = harness({ taste: { gate: 'if-needed' } });

    const waiting = await waitingTask(h, {
      salt: { ...YES_HUMAN, gate: gateFile('salt', ['amount']) },
      heat: { ...YES_HUMAN, gate: '{' },
      sour: NO_HUMAN,
    });

    expect(waiting.note).toContain('gate.heat.json is invalid');
    expect(waiting.note).toContain('read heat.md');
    expect(waiting.note).not.toContain('gate.salt.json');
    expect(waiting.note).not.toContain('gate.sour.json');
    expect(h.app.gateQuestions(waiting.id).questions.map(question => question.id)).toEqual(['amount']);
  });

  it('notes every persona on one line and writes no gate.json when none left usable questions', async () => {
    const h = harness({ taste: { gate: 'human', gateNote: 'Taste ${FAC_TASK_ID} yourself' } });

    const waiting = await waitingTask(h);

    expect(waiting.note).toBe(
      [
        `Taste ${waiting.id} yourself.`,
        'Gate questions are only in markdown (gate.salt.json is missing); read salt.md in the task folder.',
        'Gate questions are only in markdown (gate.heat.json is missing); read heat.md in the task folder.',
        'Gate questions are only in markdown (gate.sour.json is missing); read sour.md in the task folder.',
      ].join(' ')
    );

    expect(h.taskFile(waiting.id, 'gate.json')).toBeUndefined();
  });

  it('drops the questions of an earlier round', async () => {
    const h = harness({ taste: { gate: 'human' } });

    const waiting = await waitingTask(h, {
      salt: { gate: gateFile('salt', ['amount']) },
      heat: { gate: gateFile('heat', ['pan']) },
    });

    h.app.reply(waiting.id, 'Less of everything.', 'cli');
    h.runner.enqueue(...tasteRound({ salt: { gate: gateFile('salt', ['brand']) } }));
    await h.drive(waiting.id);

    expect(h.app.gateQuestions(waiting.id)).toMatchObject({ questions: [{ id: 'brand' }], mergedFrom: ['salt'] });
    expect(h.taskFile(waiting.id, 'gate.heat.json')).toBeUndefined();
  });

  it('drops the questions of a persona the new round leaves out', async () => {
    const h = harness({ taste: { gate: 'human' }, entries: { sour: NOT_WHEN_SMALL } });
    const taskId = await secondRoundWithoutSour(h, { sour: { gate: gateFile('sour', ['lemon']) } });
    expect(h.taskFile(taskId, 'gate.sour.json')).toBeDefined();

    h.runner.enqueue(taste('salt', { gate: gateFile('salt', ['amount']) }), taste('heat'));
    await h.drive(taskId);

    expect(h.app.gateQuestions(taskId).mergedFrom).toEqual(['salt']);
    expect(h.taskFile(taskId, 'gate.sour.json')).toBeUndefined();
  });
});

describe('a reply at the gate of a stage with several personas', () => {
  it('resumes each persona in its own session', async () => {
    const h = harness({ taste: { gate: 'human' } });
    const waiting = await waitingTask(h);
    const first = sessions(tastings(waiting));

    h.app.reply(waiting.id, 'Less of everything.', 'cli');
    h.runner.enqueue(...tasteRound());
    const again = await h.drive(waiting.id);

    expect(again.status).toBe('awaiting_gate');
    expect(tasters(again)).toEqual(['salt', 'heat', 'sour', 'salt', 'heat', 'sour']);
    expect(new Set(first).size).toBe(3);

    const replies = h.runner.runs.slice(4);
    expect(resumed(replies)).toEqual(first);

    for (const { request } of replies) {
      expect(request.firstMessage).toContain('Less of everything.');
    }
  });

  it('moves on when every persona reports NO after the reply', async () => {
    const h = harness({ taste: { gate: 'if-needed' } });
    const waiting = await waitingTask(h, { salt: YES_HUMAN });

    h.app.reply(waiting.id, 'Less of everything.', 'cli');
    h.runner.enqueue(...tasteRound({ salt: NO_HUMAN, heat: NO_HUMAN, sour: NO_HUMAN }), serve());
    const done = await h.drive(waiting.id);

    expect(done.status).toBe('done');
  });

  it('runs every persona of the round although the task became smaller', async () => {
    const h = harness({ taste: { gate: 'human' }, entries: { sour: NOT_WHEN_SMALL } });
    const waiting = await waitingTask(h, { salt: { signals: ['SIZE: SMALL'] } });

    h.app.reply(waiting.id, 'Less of everything.', 'cli');
    h.runner.enqueue(...tasteRound());
    const again = await h.drive(waiting.id);

    expect(waiting.size?.value).toBe('small');
    expect(tasters(again).slice(3)).toEqual(['salt', 'heat', 'sour']);
  });

  it('runs the stage again in the same sessions although the task became too small for it', async () => {
    const h = harness({ taste: { gate: 'human', ...NOT_WHEN_SMALL } });
    const waiting = await waitingTask(h, { salt: { signals: ['SIZE: SMALL'] } });

    h.app.reply(waiting.id, 'Less of everything.', 'cli');
    h.runner.enqueue(...tasteRound());
    const again = await h.drive(waiting.id);

    expect(waiting.size).toEqual({ value: 'small', source: 'signal' });
    expect(again).toMatchObject({ status: 'awaiting_gate', stage: 'taste' });
    expect(tastings(again).map(run => run.kind)).not.toContain('skipped');
    expect(resumed(h.runner.runs.slice(4))).toEqual(sessions(tastings(waiting)));
  });

  it('runs only the personas of the latest round, in the sessions of that round', async () => {
    const h = harness({ taste: { gate: 'human' }, entries: { sour: NOT_WHEN_SMALL } });
    const taskId = await secondRoundWithoutSour(h);
    h.runner.enqueue(taste('salt'), taste('heat'));
    const waiting = await h.drive(taskId);

    h.app.reply(taskId, 'Less of everything.', 'cli');
    h.runner.enqueue(taste('salt'), taste('heat'));
    const again = await h.drive(taskId);

    expect(again.status).toBe('awaiting_gate');
    expect(tasters(again)).toEqual(['salt', 'heat', 'sour', 'salt', 'heat', 'salt', 'heat']);
    expect(resumed(h.runner.runs.slice(6))).toEqual(sessions(tastings(waiting).slice(3)));
  });

  it('still runs every persona when a message follows the reply before the round starts', async () => {
    const h = harness({ taste: { gate: 'human' } });
    const waiting = await waitingTask(h);
    const first = sessions(tastings(waiting));

    h.app.reply(waiting.id, 'Less of everything.', 'cli');
    h.app.say(waiting.id, 'And hurry.');
    h.runner.enqueue(NOTED, NOTED, NOTED, ...tasteRound());
    await h.drive(waiting.id);

    expect(resumed(h.runner.runs.slice(7))).toEqual(first);
  });
});

describe('a resumed reply at the gate of a stage with several personas', () => {
  it('runs the stage again although the task became too small for it', async () => {
    const h = harness({ taste: { gate: 'human', ...NOT_WHEN_SMALL } });
    const taskId = await resumedReply(h);

    h.runner.enqueue(...tasteRound());
    const again = await h.drive(taskId);

    expect(again).toMatchObject({ status: 'awaiting_gate', stage: 'taste', size: { value: 'small' } });
    expect(again).not.toHaveProperty('repliedStage');
    expect(again.runs.map(run => run.kind)).not.toContain('skipped');

    const prompts = h.runner.runs.slice(7).map(run => run.request.firstMessage);
    expect(prompts).toHaveLength(3);
    expect(prompts.every(prompt => prompt.includes('Less of everything.'))).toBe(true);
  });

  it('runs every persona of the round in a new session although none fits the size', async () => {
    const h = harness({
      taste: { gate: 'human', ...NOT_WHEN_SMALL },
      entries: { salt: NOT_WHEN_SMALL, heat: NOT_WHEN_SMALL, sour: NOT_WHEN_SMALL },
    });

    const taskId = await resumedReply(h);

    h.runner.enqueue(...tasteRound());
    const again = await h.drive(taskId);

    expect(again).toMatchObject({ status: 'awaiting_gate', stage: 'taste' });
    expect(tasters(again).slice(6)).toEqual(['salt', 'heat', 'sour']);
    expect(resumed(h.runner.runs.slice(7))).toEqual([undefined, undefined, undefined]);
  });
});

describe('a message at the gate of a stage with several personas', () => {
  it('reaches each persona in its own session and leaves the gate open', async () => {
    const h = harness({ taste: { gate: 'human' } });
    const waiting = await waitingTask(h, { salt: { gate: gateFile('salt', ['amount']) } });
    const questions = h.app.gateQuestions(waiting.id);

    h.app.say(waiting.id, 'What if we use less?');
    h.runner.enqueue(NOTED, NOTED, NOTED);
    const asked = await h.drive(waiting.id);

    expect(asked).toMatchObject({ status: 'awaiting_gate', stage: 'taste', note: waiting.note });
    expect(h.app.gateQuestions(waiting.id)).toEqual(questions);
    expect(new Set(resumed(h.runner.runs.slice(4)))).toEqual(new Set(sessions(tastings(waiting))));
  });
});

describe('a late message to the personas of a round', () => {
  it('stays in the round, so a reply still reaches every persona', async () => {
    const h = harness({ taste: { gate: 'human' } });
    const task = h.newTask();

    const sayMore = () => {
      h.app.say(task.id, 'One more thing.');
    };

    h.runner.enqueue(cook(), ...tasteRound({ sour: { after: sayMore } }), NOTED, NOTED, NOTED);
    const waiting = await h.drive(task.id);

    h.app.reply(task.id, 'Less of everything.', 'cli');
    h.runner.enqueue(...tasteRound());
    const again = await h.drive(task.id);

    expect(tasters(waiting)).toHaveLength(6);
    expect(new Set(tasters(waiting).slice(3))).toEqual(new Set(['salt', 'heat', 'sour']));
    expect(tasters(again).slice(6)).toEqual(['salt', 'heat', 'sour']);
    expect(resumed(h.runner.runs.slice(7))).toEqual(sessions(tastings(waiting).slice(0, 3)));
  });
});

describe('skipUnless naming a stage with several personas', () => {
  it.each<{ name: string; round: TasteRound; served: string }>([
    { name: 'skips when every persona said NO', round: {}, served: 'skipped' },
    { name: 'runs when one persona said YES', round: { salt: BLAND_YES }, served: 'persona' },
    { name: 'runs when one persona gave no signal', round: { heat: {} }, served: 'persona' },
  ])('$name', async ({ round, served }) => {
    const h = harness({ serve: SKIP_IF_NOT_BLAND });
    const task = h.newTask();
    h.runner.enqueue(cook(), ...tasteRound({ salt: BLAND_NO, heat: BLAND_NO, sour: BLAND_NO, ...round }), serve());

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
    expect(done.runs.at(-1)).toMatchObject({ stage: 'serve', kind: served });
  });

  it('ignores the signal of a persona that only an earlier round ran', async () => {
    const h = harness({ serve: SKIP_IF_NOT_BLAND, entries: { sour: NOT_WHEN_SMALL } });
    const taskId = await secondRoundWithoutSour(h, { salt: BLAND_NO, sour: BLAND_YES });

    h.runner.enqueue(taste('salt', BLAND_NO), taste('heat', BLAND_NO));
    const done = await h.drive(taskId);

    expect(done.runs.at(-1)).toMatchObject({ stage: 'serve', skipReason: '"taste" reported BLAND: NO' });
  });
});
