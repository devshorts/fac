import { describe, expect, it } from 'vitest';

import { WorkflowSchema } from '../config/schema.js';
import { agentRun, commandRun, taskView, type TaskViewOptions, tuiTestConfig } from '../testing/fake-factory-app.js';
import { RunTimes } from '../testing/run-times.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import {
  awaitedIds,
  briefChatLabel,
  briefFailure,
  compactStatusLine,
  dependencyIdsLabel,
  dependencyWaitLabel,
  gateKeyFile,
  messageRecipients,
  noteText,
  questionCountLabel,
  queueMarkers,
  sessionResumeCommandLine,
  shellQuote,
  sizeDetailLabel,
  sizeLabel,
  type StagePersona,
  stagePersonas,
  stageStartedAt,
  statusLabel,
  waitingLabel,
  workingPersonas,
} from './task-labels.js';

const HELD_AT_GATE = { held: { next: 'gate' as const, talked: false } };
const ESCALATION = { after: 1, runner: 'ollama' as const, model: 'qwen3-coder:30b' };

/** Salt and sour still taste; heat is done. */
const TASTE_RUNS = [
  RunTimes.run({ stage: 'taste', persona: 'salt', round: 1, from: 10 }),
  RunTimes.run({ stage: 'taste', persona: 'heat', round: 1, from: 10, to: 20 }),
  RunTimes.run({ stage: 'taste', persona: 'sour', round: 1, from: 10 }),
];

function names(personas: readonly StagePersona[]): string[] {
  return personas.map(({ persona }) => persona);
}

describe('sessionResumeCommandLine', () => {
  it('quotes only the words that need it', () => {
    expect(shellQuote('--resume')).toBe('--resume');
    expect(shellQuote("it's here")).toBe("'it'\\''s here'");
  });

  it('changes into the worktree before resuming', () => {
    const line = sessionResumeCommandLine({
      argv: ['claude', '--resume', 'abc-123', '--name', 'fac T-001 plan (planner)'],
      cwd: '/repo/.factory/worktrees/T-001',
      sessionName: 'fac T-001 plan (planner)',
    });

    expect(line).toBe("cd /repo/.factory/worktrees/T-001 && claude --resume abc-123 --name 'fac T-001 plan (planner)'");
  });
});

describe('gateKeyFile', () => {
  const config = tuiTestConfig();

  it('is the last file the stage persona writes', () => {
    expect(gateKeyFile(config, 'synthesize')).toBe('questions.md');
    expect(gateKeyFile(config, 'design')).toBe('design.md');
    expect(gateKeyFile(config, 'plan')).toBe('plan.md');
  });

  it('is undefined for unknown and command stages', () => {
    const withCommand = {
      ...config,
      workflow: WorkflowSchema.parse({ stages: [{ name: 'ci', description: 'CI', run: 'true' }] }),
    };

    expect(gateKeyFile(config, 'nope')).toBeUndefined();
    expect(gateKeyFile(withCommand, 'ci')).toBeUndefined();
  });
});

describe('dependencyIdsLabel', () => {
  it('lists the ids and marks the cancelled and split ones', () => {
    const ended = { cancelled: ['T-002'], split: ['T-003'] };

    expect(dependencyIdsLabel(['T-001', 'T-002', 'T-003'], ended)).toBe('T-001, T-002 (cancelled), T-003 (split)');
    expect(dependencyIdsLabel([], ended)).toBe('');
  });
});

describe('dependencyWaitLabel', () => {
  it('names the open dependencies of a waiting task', () => {
    const view = taskView('T-003', {
      status: 'awaiting_tasks',
      waitsFor: ['T-001', 'T-002'],
      ended: { cancelled: ['T-002'] },
    });

    expect(dependencyWaitLabel(view)).toBe('waits for T-001, T-002 (cancelled)');
  });

  it('names the task that holds a waiting one, unless a dependency is open', () => {
    const view = taskView('T-130', { status: 'awaiting_tasks', stageHold: { taskId: 'T-126', reason: 'conflict' } });

    expect(dependencyWaitLabel(view)).toBe('waits for T-126 to merge its conflict fix');
    expect(dependencyWaitLabel({ ...view, waitsFor: ['T-001'] })).toBe('waits for T-001');
  });

  it('names the holding task when heldSince shows the hold is why it waits, even with an open dependency', () => {
    const view = taskView('T-130', {
      status: 'awaiting_tasks',
      heldSince: '2026-01-01T00:00:00.000Z',
      waitsFor: ['T-001'],
      stageHold: { taskId: 'T-126', reason: 'conflict' },
    });

    expect(dependencyWaitLabel(view)).toBe('waits for T-126 to merge its conflict fix');
    expect(awaitedIds(view)).toEqual(['T-126']);
  });

  it('is undefined with no open dependency and in any other status', () => {
    expect(dependencyWaitLabel(taskView('T-003', { status: 'awaiting_tasks' }))).toBeUndefined();
    expect(dependencyWaitLabel(taskView('T-003', { status: 'running', waitsFor: ['T-001'] }))).toBeUndefined();
  });
});

describe('noteText', () => {
  it('says what a waiting task waits for, else shows its note', () => {
    const held = taskView('T-130', {
      status: 'awaiting_tasks',
      note: 'old',
      stageHold: { taskId: 'T-126', reason: 'conflict' },
    });

    expect(noteText(held)).toBe('waits for T-126 to merge its conflict fix');
    expect(noteText(taskView('T-130', { status: 'blocked', note: 'needs a key' }))).toBe('needs a key');
    expect(noteText(taskView('T-130', { status: 'running' }))).toBeUndefined();
  });

  it('says that an answered or resumed task waits for a free slot', () => {
    const view = taskView('T-130', { status: 'failed', note: 'did not pass', waitsForSlot: true });

    expect(noteText(view)).toBe('waits for a free slot');
  });
});

describe('noteText of a held task', () => {
  it('tells how to go on instead of the note of its gate', () => {
    const view = taskView('T-001', { status: 'brainstorming', note: 'Approving ships.', brainstorm: HELD_AT_GATE });

    expect(noteText(view)).toContain('Go on with `fac brainstorm T-001 --off`.');
    expect(noteText(view)).not.toContain('Approving ships.');
  });
});

describe('stagePersonas', () => {
  it('names the persona and runner of a stage with one persona', () => {
    expect(stagePersonas(tuiTestConfig(), { stage: 'design' })).toEqual([{ persona: 'designer', runner: 'claude' }]);
  });

  it('carries the persona model when it sets one', () => {
    const config = new TastingWorkflow({ chef: { model: 'opus' } }).config();

    expect(stagePersonas(config, { stage: 'cook' })).toEqual([{ persona: 'chef', runner: 'claude', model: 'opus' }]);
  });

  it('lists every persona of a stage with several, in config order', () => {
    expect(names(stagePersonas(new TastingWorkflow().config(), { stage: 'taste' }))).toEqual(['salt', 'heat', 'sour']);
  });

  it('leaves out the personas that do not run for the size, and lists all without one', () => {
    const config = new TastingWorkflow({
      entries: { salt: { sizes: ['medium'] }, heat: { sizes: ['medium'] } },
    }).config();

    expect(names(stagePersonas(config, { stage: 'taste', size: { value: 'small', source: 'given' } }))).toEqual([
      'sour',
    ]);

    expect(names(stagePersonas(config, { stage: 'taste' }))).toEqual(['salt', 'heat', 'sour']);
  });

  it('leaves out a persona that is not loaded', () => {
    const config = new TastingWorkflow().config();
    const personas = new Map([...config.personas].filter(([name]) => name !== 'heat'));

    expect(names(stagePersonas({ ...config, personas }, { stage: 'taste' }))).toEqual(['salt', 'sour']);
  });

  it.each(['plate', 'nope'])('is empty for "%s", a command or unknown stage', stage => {
    expect(stagePersonas(new TastingWorkflow().config(), { stage })).toEqual([]);
  });

  it('reports the runner and model the next run uses once a step takes effect', () => {
    const config = new TastingWorkflow({ cook: { escalate: [ESCALATION] } }).config();

    expect(stagePersonas(config, { stage: 'cook', stageFailures: {} })).toEqual([
      { persona: 'chef', runner: 'claude' },
    ]);

    expect(stagePersonas(config, { stage: 'cook', stageFailures: { cook: 1 } })).toEqual([
      { persona: 'chef', runner: 'ollama', model: 'qwen3-coder:30b' },
    ]);
  });

  it('escalates only the persona whose entry has the step', () => {
    const config = new TastingWorkflow({ entries: { heat: { escalate: [ESCALATION] } } }).config();

    expect(stagePersonas(config, { stage: 'taste', stageFailures: { taste: 1 } })).toEqual([
      { persona: 'salt', runner: 'claude' },
      { persona: 'heat', runner: 'ollama', model: 'qwen3-coder:30b' },
      { persona: 'sour', runner: 'claude' },
    ]);
  });
});

describe('messageRecipients', () => {
  const config = new TastingWorkflow().config();

  it('names the working personas only', () => {
    const view = taskView('T-001', { status: 'running', stage: 'taste', runs: TASTE_RUNS });

    expect(messageRecipients(config, view)).toBe('salt, sour');
  });

  it('names every persona of the stage when nobody works', () => {
    const view = taskView('T-001', { status: 'blocked', stage: 'taste', runs: TASTE_RUNS });

    expect(messageRecipients(config, view)).toBe('salt, heat, sour');
  });

  it('is undefined for a stage without personas', () => {
    expect(messageRecipients(config, taskView('T-001', { status: 'running', stage: 'plate' }))).toBeUndefined();
  });
});

describe('statusLabel', () => {
  it.each<{ options: TaskViewOptions; expected: string }>([
    { options: { status: 'running' }, expected: 'running' },
    { options: { status: 'running', brainstorm: {} }, expected: 'running (brainstorm)' },
    { options: { status: 'running', stale: true, brainstorm: {} }, expected: 'running (stale) (brainstorm)' },
    { options: { status: 'brainstorming', brainstorm: HELD_AT_GATE }, expected: 'brainstorming' },
  ])('names $expected', ({ options, expected }) => {
    expect(statusLabel(taskView('T-001', options))).toBe(expected);
  });
});

describe('waitingLabel', () => {
  it.each([
    {
      name: 'running task',
      view: taskView('T-001', { status: 'running' }),
      keyFile: undefined,
      expected: undefined,
    },
    {
      name: 'stale driver',
      view: taskView('T-001', { status: 'running', stale: true }),
      keyFile: undefined,
      expected: 'stale driver',
    },
    { name: 'blocked', view: taskView('T-001', { status: 'blocked' }), keyFile: undefined, expected: 'blocked' },
    { name: 'failed', view: taskView('T-001', { status: 'failed' }), keyFile: undefined, expected: 'failed' },
    {
      name: 'held in a brainstorm',
      view: taskView('T-001', { status: 'brainstorming' }),
      keyFile: 'plan.md',
      expected: 'end brainstorm',
    },
    {
      name: 'waiting for a task that can still be done',
      view: taskView('T-001', { status: 'awaiting_tasks', waitsFor: ['T-002'] }),
      keyFile: undefined,
      expected: undefined,
    },
    {
      name: 'waiting for cancelled tasks',
      view: taskView('T-001', {
        status: 'awaiting_tasks',
        waitsFor: ['T-002', 'T-003', 'T-004'],
        ended: { cancelled: ['T-002', 'T-004'] },
      }),
      keyFile: undefined,
      expected: 'T-002, T-004 cancelled',
    },
    {
      name: 'waiting for a cancelled and a split task',
      view: taskView('T-001', {
        status: 'awaiting_tasks',
        waitsFor: ['T-002', 'T-003'],
        ended: { cancelled: ['T-002'], split: ['T-003'] },
      }),
      keyFile: undefined,
      expected: 'T-002 cancelled, T-003 split',
    },
    {
      name: 'questions',
      view: taskView('T-001', { status: 'awaiting_gate', stage: 'synthesize' }),
      keyFile: 'questions.md',
      expected: 'answer questions',
    },
    {
      name: 'design',
      view: taskView('T-001', { status: 'awaiting_gate', stage: 'design' }),
      keyFile: 'design.md',
      expected: 'review design',
    },
    {
      name: 'plan',
      view: taskView('T-001', { status: 'awaiting_gate', stage: 'plan' }),
      keyFile: 'plan.md',
      expected: 'approve plan',
    },
    {
      name: 'onboarding',
      view: taskView('T-001', { status: 'awaiting_gate', stage: 'propose' }),
      keyFile: 'onboarding.md',
      expected: 'review onboarding',
    },
    {
      name: 'no key file',
      view: taskView('T-001', { status: 'awaiting_gate', stage: 'merge' }),
      keyFile: undefined,
      expected: 'approve merge',
    },
  ])('$name', ({ view, keyFile, expected }) => {
    expect(waitingLabel(view, keyFile)).toBe(expected);
  });
});

describe('questionCountLabel', () => {
  it.each([
    [undefined, undefined],
    [0, undefined],
    [1, '1 question'],
    [2, '2 questions'],
  ])('labels a count of %j as %j', (gateQuestionCount, expected) => {
    const view = taskView('T-001', { status: 'awaiting_gate', gateQuestionCount });

    expect(questionCountLabel(view)).toBe(expected);
  });
});

describe('size labels', () => {
  it.each([
    {
      name: 'given',
      view: taskView('T-001', { status: 'ready', size: { value: 'small', source: 'given' } }),
      short: 'small',
      detail: 'small (set by --size)',
    },
    {
      name: 'signal',
      view: taskView('T-001', { status: 'ready', size: { value: 'medium', source: 'signal' } }),
      short: 'medium',
      detail: 'medium (chosen at intake)',
    },
    { name: 'unsized', view: taskView('T-001', { status: 'ready' }), short: '-', detail: '-' },
  ])('$name', ({ view, short, detail }) => {
    expect(sizeLabel(view)).toBe(short);
    expect(sizeDetailLabel(view)).toBe(detail);
  });
});

describe('queueMarkers', () => {
  it.each([
    { name: 'an eligible task', entry: { waitsFor: [] }, expected: [] },
    { name: 'a waiting task', entry: { waitsFor: ['T-008', 'T-009'] }, expected: ['waits for T-008, T-009'] },
    {
      name: 'a task held without a reason',
      entry: { waitsFor: [], hold: { source: 'cli' as const } },
      expected: ['held by cli'],
    },
    {
      name: 'a waiting task held with a reason',
      entry: { waitsFor: ['T-008'], hold: { source: 'skill' as const, reason: 'waits for T-011' } },
      expected: ['waits for T-008', 'held by skill: waits for T-011'],
    },
  ])('describes $name', ({ entry, expected }) => {
    expect(queueMarkers(entry)).toEqual(expected);
  });
});

describe('stageStartedAt', () => {
  const plan = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
  const structure1 = agentRun('r2', { stage: 'structure', persona: 'critic', startedAt: '2026-01-01T10:05:00.000Z' });
  const structure2 = agentRun('r3', { stage: 'structure', persona: 'critic', startedAt: '2026-01-01T10:20:00.000Z' });

  it('is the start of the earliest run in the trailing streak of the current stage', () => {
    expect(stageStartedAt({ stage: 'structure', runs: [plan, structure1, structure2] })).toBe(
      '2026-01-01T10:05:00.000Z'
    );
  });

  it('ignores an earlier streak of the same stage', () => {
    const replan = agentRun('r4', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:30:00.000Z' });

    expect(stageStartedAt({ stage: 'plan', runs: [plan, structure1, replan] })).toBe('2026-01-01T10:30:00.000Z');
  });

  it('is undefined before the stage has a run', () => {
    expect(stageStartedAt({ stage: 'build', runs: [plan] })).toBeUndefined();
  });
});

describe('compactStatusLine', () => {
  const runs = [
    agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' }),
    agentRun('r2', { stage: 'structure', persona: 'critic', startedAt: '2026-01-01T10:05:00.000Z' }),
    agentRun('r3', { stage: 'structure', persona: 'critic', startedAt: '2026-01-01T10:20:00.000Z' }),
  ];

  it('shows the stage, size, status, time in stage from the given clock and who works', () => {
    const view = taskView('T-001', {
      status: 'running',
      stage: 'structure',
      runs,
      size: { value: 'medium', source: 'given' },
    });

    expect(compactStatusLine(view, new Date('2026-01-01T10:32:00.000Z'))).toBe(
      'structure  medium  running  27m00s in stage  critic working'
    );
  });

  it('names every working persona of a stage with several', () => {
    const view = taskView('T-001', { status: 'running', stage: 'taste', runs: TASTE_RUNS });

    expect(compactStatusLine(view, RunTimes.at(70))).toBe('taste  -  running  1m00s in stage  salt, sour working');
  });

  it('shows a dash for the size and the time before the stage runs', () => {
    const view = taskView('T-001', {
      status: 'ready',
      stage: 'pr',
      runs: [commandRun('r1', { stage: 'build', startedAt: '2026-01-01T10:00:00.000Z' })],
    });

    expect(compactStatusLine(view, new Date('2026-01-01T10:32:00.000Z'))).toBe('pr  -  ready  - in stage');
  });
});

describe('briefChatLabel', () => {
  it('shows the status, and the error of a failed update', () => {
    expect(briefChatLabel(undefined)).toBe('-');
    expect(briefChatLabel({ status: 'updating', runs: [] })).toBe('updating');
    expect(briefChatLabel({ status: 'failed', runs: [], error: 'exit 2' })).toBe('failed: exit 2');
  });
});

describe('briefFailure', () => {
  it('puts the error of a failed update on one line', () => {
    expect(briefFailure({ status: 'failed', runs: [], error: 'git failed:\n  no ref' })).toBe(
      'The brief update failed: git failed: no ref'
    );
  });

  it('is undefined for every other state', () => {
    expect(briefFailure(undefined)).toBeUndefined();
    expect(briefFailure({ status: 'idle', runs: [] })).toBeUndefined();
    expect(briefFailure({ status: 'updating', runs: [] })).toBeUndefined();
  });
});

describe('workingPersonas', () => {
  it.each<{ name: string; options: Partial<TaskViewOptions>; expected: string[] }>([
    { name: 'the personas whose run is open', options: {}, expected: ['salt', 'sour'] },
    {
      name: 'the personas that answer a message at a gate',
      options: { status: 'awaiting_gate', driverAlive: true },
      expected: ['salt', 'sour'],
    },
    {
      name: 'nobody at a gate whose driver is dead',
      options: { status: 'awaiting_gate', driverAlive: false },
      expected: [],
    },
    { name: 'nobody when the driver is dead', options: { driverAlive: false }, expected: [] },
    { name: 'nobody when the task is paused', options: { status: 'paused', driverAlive: true }, expected: [] },
    {
      name: 'nobody when an earlier driver left the runs open',
      options: { driverStartedAt: RunTimes.iso(30) },
      expected: [],
    },
    {
      name: 'nobody during a command',
      options: { runs: [RunTimes.run({ stage: 'plate', from: 10 })] },
      expected: [],
    },
    {
      name: 'a scope run by its label',
      options: {
        runs: [
          RunTimes.run({ stage: 'taste', persona: 'salt', round: 1, from: 10 }),
          RunTimes.run({ stage: 'taste', persona: 'salt', scope: 'a/b', round: 1, from: 10 }),
        ],
      },
      expected: ['salt', 'salt for a/b'],
    },
  ])('names $name', ({ options, expected }) => {
    const view = taskView('T-001', {
      status: 'running',
      driverStartedAt: RunTimes.iso(0),
      runs: TASTE_RUNS,
      ...options,
    });

    expect(workingPersonas(view)).toEqual(expected);
  });
});
