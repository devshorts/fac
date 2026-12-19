import { describe, expect, it } from 'vitest';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { Tone } from '../text/theme.js';

import { type TaskStatus, TaskStatusSchema } from '../../tasks/task-state.js';
import { agentRun, taskView, tuiTestConfig } from '../../testing/fake-factory-app.js';
import { customKeys } from '../../testing/key-overrides.js';
import { RunTimes } from '../../testing/run-times.js';
import { TastingWorkflow } from '../../testing/tasting-workflow.js';
import { brainstormNote } from '../../views/brainstorm-text.js';
import { DEFAULT_KEY_BINDINGS } from '../key-binding-set.js';
import { lineText, type StyledLine } from '../text/styled-text.js';
import { buildHeader, headerLines, headerRows, type TaskViewHeader } from './task-view-header.js';

function viewAt(status: TaskStatus, options: { stage?: string; note?: string; stale?: boolean } = {}): TaskView {
  const view = taskView('T-001', { status, stage: options.stage ?? 'synthesize', stale: options.stale });

  return { ...view, task: { ...view.task, note: options.note } };
}

function header(status: TaskStatus, options: { stage?: string; note?: string; stale?: boolean } = {}): TaskViewHeader {
  return buildHeader(viewAt(status, options), tuiTestConfig());
}

/** A task held for a talk at synthesize, after a run with or without a session. */
function heldView(withSession: boolean): TaskView {
  const run = agentRun('r1', { stage: 'synthesize', persona: 'synthesizer', startedAt: '2026-01-01T10:00:00.000Z' });

  return taskView('T-001', {
    status: 'brainstorming',
    stage: 'synthesize',
    runs: [withSession ? { ...run, sessionId: 'sess-1' } : run],
    brainstorm: { held: { next: 'gate', talked: false } },
  });
}

function powerlineHeader(...[status, options]: Parameters<typeof viewAt>): TaskViewHeader {
  return buildHeader(viewAt(status, options), tuiTestConfig({ powerline: true }));
}

const SOLID_ARROW = '\ue0b0';
const THIN_ARROW = '\ue0b1';
const DIVIDER = '\u2502';
const NO_CHANGE_NOTE = 'no change needed (planner at plan): works as designed';
const PRIVATE_USE = /[\ue000-\uf8ff]/;
const STATUSES = TaskStatusSchema.options;

type SpanRow = [text: string, tone: Tone, background: Tone | undefined, bold: boolean];

function stageRow(built: TaskViewHeader, width: number): StyledLine {
  return headerLines(built, width, DEFAULT_KEY_BINDINGS)[1];
}

function styledRow(built: TaskViewHeader, width: number): SpanRow[] {
  return stageRow(built, width).spans.map(piece => [piece.text, piece.tone, piece.background, piece.bold ?? false]);
}

/** The note line as text; undefined when the header has none. */
function noteRow(built: TaskViewHeader, width: number, keys = DEFAULT_KEY_BINDINGS): string | undefined {
  const [, , note] = headerLines(built, width, keys);

  return note === undefined ? undefined : lineText(note);
}

/** Writes the solid arrows as `>`. */
function rowText(built: TaskViewHeader, width: number): string {
  return lineText(stageRow(built, width)).replaceAll(SOLID_ARROW, '>');
}

describe('buildHeader', () => {
  it.each([
    {
      status: 'awaiting_gate' as const,
      pill: 'waiting on you',
      tone: 'yellow',
      glyph: '...',
      text: 'synthesize: answer questions',
      keys: ['a approve', 'r reply'],
    },
    {
      status: 'blocked' as const,
      pill: 'blocked',
      tone: 'red',
      glyph: 'x',
      text: 'synthesize: needs you',
      keys: ['p retry', 'r reply', 'L see the output'],
    },
    {
      status: 'failed' as const,
      pill: 'failed',
      tone: 'red',
      glyph: 'x',
      text: 'synthesize: did not pass',
      keys: ['p retry', 'r reply', 'L see the output'],
    },
    {
      status: 'paused' as const,
      pill: 'paused',
      tone: 'dim',
      glyph: '...',
      text: 'synthesize: on hold',
      keys: ['p resume'],
    },
  ])('notes what a task that is $status needs', ({ status, pill, tone, glyph, text, keys }) => {
    const built = header(status);

    expect(built.status).toBe(pill);
    expect(built.statusTone).toBe(tone);
    expect(built.note?.glyph).toBe(glyph);
    expect(built.note?.text).toBe(text);

    expect(built.note?.keys.map(key => `${DEFAULT_KEY_BINDINGS.keyText(key.action, 'tabs')} ${key.label}`)).toEqual(
      keys
    );
  });

  it.each([
    { status: 'running', pill: 'running', tone: 'cyan' },
    { status: 'ready', pill: 'ready', tone: 'dim' },
    { status: 'awaiting_tasks', pill: 'waiting on tasks', tone: 'dim' },
    { status: 'done', pill: 'done', tone: 'green' },
    { status: 'cancelled', pill: 'cancelled', tone: 'dim' },
    { status: 'split', pill: 'split', tone: 'dim' },
  ] as const)('has no note for a task that is $status, even when the task has one', ({ status, pill, tone }) => {
    const built = header(status, { note: 'working on it' });

    expect(built).toMatchObject({ status: pill, statusTone: tone });
    expect(built.note).toBeUndefined();
    expect(headerLines(built, 120, DEFAULT_KEY_BINDINGS)).toHaveLength(2);
    expect(headerRows(built)).toBe(2);
  });

  it('tells a held task how to talk and how to end, with the talk and toggle keys', () => {
    const built = buildHeader(heldView(true), tuiTestConfig());

    expect(built).toMatchObject({ status: 'brainstorming', statusTone: 'yellow' });

    expect(built.note).toEqual({
      glyph: '...',
      text: `synthesize: ${brainstormNote(heldView(true).task)}`,
      keys: [
        { action: 'talk', label: 'talk' },
        { action: 'toggle-brainstorm', label: 'end brainstorm' },
      ],
    });
  });

  it('offers only the toggle key for a held task with no session to talk to', () => {
    expect(buildHeader(heldView(false), tuiTestConfig()).note?.keys).toEqual([
      { action: 'toggle-brainstorm', label: 'end brainstorm' },
    ]);
  });

  it('marks a task that will hold for a talk', () => {
    const view = taskView('T-001', { status: 'running', stage: 'synthesize', brainstorm: {} });

    expect(buildHeader(view, tuiTestConfig())).toMatchObject({ status: 'running (brainstorm)', statusTone: 'cyan' });
  });

  it('says why a done task needed no change, without its stage and without keys', () => {
    const view = viewAt('done', { stage: 'cleanup', note: NO_CHANGE_NOTE });
    const noChanges = { by: 'planner', stage: 'plan', reason: 'works as designed' };

    const built = buildHeader({ ...view, task: { ...view.task, noChanges } }, tuiTestConfig());

    expect(built.note).toEqual({ glyph: '+', text: NO_CHANGE_NOTE, keys: [] });
    expect(headerRows(built)).toBe(3);
    expect(noteRow(built, 80)).toBe(`+ ${NO_CHANGE_NOTE}`);
    expect(noteRow(built, 20)?.length).toBeLessThanOrEqual(20);
  });

  it('lists every stage in order: earlier done, the task stage current, later future', () => {
    expect(header('blocked').stages).toEqual([
      { name: 'plan', state: 'done' },
      { name: 'synthesize', state: 'current' },
      { name: 'design', state: 'future' },
    ]);
  });

  it('marks every stage done when the task is done', () => {
    expect(header('done', { stage: 'design' }).stages.map(stage => stage.state)).toEqual(['done', 'done', 'done']);
  });

  it('marks no stage current when the task is cancelled', () => {
    expect(header('cancelled').stages.map(stage => stage.state)).toEqual(['done', 'future', 'future']);
  });

  it('uses the last non-empty line of the task note', () => {
    expect(header('blocked', { note: 'first try failed\ncommand exited with code 1\n\n' }).note?.text).toBe(
      'synthesize: command exited with code 1'
    );
  });

  it('says that an answered task waits for a slot, in dim and without keys', () => {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'synthesize', waitsForSlot: true });

    const built = buildHeader(view, tuiTestConfig());

    expect(built.status).toBe('waiting for a slot');
    expect(built.statusTone).toBe('dim');
    expect(built.note).toMatchObject({ text: 'synthesize: waits for a free slot', keys: [] });
  });

  it('says the driver stopped and keeps the stale mark in the pill', () => {
    const built = header('running', { stale: true, note: 'working on it' });

    expect(built.status).toBe('running (stale)');
    expect(noteRow(built, 120)).toBe('... synthesize: driver stopped   -> t talk  s stop');
    expect(headerRows(built)).toBe(3);
  });

  it('names the tasks that a waiting task waits for', () => {
    const view = taskView('T-003', {
      status: 'awaiting_tasks',
      stage: 'synthesize',
      waitsFor: ['T-001', 'T-002'],
      ended: { cancelled: ['T-002'] },
    });

    expect(noteRow(buildHeader(view, tuiTestConfig()), 120)).toBe(
      '... synthesize: waits for T-001, T-002 (cancelled)   -> p pause'
    );
  });

  it('says what holds a waiting task', () => {
    const view = taskView('T-130', {
      status: 'awaiting_tasks',
      stage: 'synthesize',
      stageHold: { taskId: 'T-126', reason: 'conflict' },
    });

    expect(noteRow(buildHeader(view, tuiTestConfig()), 120)).toBe(
      '... synthesize: waits for T-126 to merge its conflict fix   -> p pause'
    );
  });

  it('names every working persona of a stage with several', () => {
    const tasting = (heat: { to?: number }): TaskViewHeader => {
      const runs = [
        RunTimes.run({ stage: 'taste', persona: 'salt', round: 1, from: 10 }),
        RunTimes.run({ stage: 'taste', persona: 'heat', round: 1, from: 10, ...heat }),
        RunTimes.run({ stage: 'taste', persona: 'sour', round: 1, from: 10 }),
      ];

      return buildHeader(
        taskView('T-001', { status: 'running', stage: 'taste', runs }),
        new TastingWorkflow().config()
      );
    };

    const all = tasting({});
    const heatDone = tasting({ to: 20 });

    expect(noteRow(all, 120)).toBe('... taste: salt, heat, sour working');
    expect(headerRows(all)).toBe(3);
    expect(noteRow(heatDone, 120)).toBe('... taste: salt, sour working');
  });

  it.each([
    { name: 'a stage with one persona', stage: 'cook', persona: 'chef' },
    { name: 'a stage whose other personas do not run for the size', stage: 'taste', persona: 'sour' },
  ])('has no note while the lone persona of $name works', ({ stage, persona }) => {
    const config = new TastingWorkflow({
      entries: { salt: { sizes: ['medium'] }, heat: { sizes: ['medium'] } },
    }).config();

    const view = taskView('T-001', {
      status: 'running',
      stage,
      size: { value: 'small', source: 'given' },
      runs: [RunTimes.run({ stage, persona, round: 1, from: 10 })],
    });

    const built = buildHeader(view, config);

    expect(built.note).toBeUndefined();
    expect(headerRows(built)).toBe(2);
  });

  it('names what the gate waits for instead of the engine gate note', () => {
    expect(
      header('awaiting_gate', { stage: 'design', note: 'Approve or reply to continue past design' }).note?.text
    ).toBe('design: review design');
  });
});

describe('headerLines', () => {
  const blocked = header('blocked', { note: 'command exited with code 1' });

  it('puts the id and title bold and bright on the first line', () => {
    const [title] = headerLines(blocked, 80, DEFAULT_KEY_BINDINGS);

    expect(lineText(title)).toBe('T-001  Task T-001');
    expect(title.spans.every(piece => piece.bold === true && piece.tone === 'bright')).toBe(true);
  });

  it('writes the glyph, the note and the next keys', () => {
    const [, , note] = headerLines(blocked, 100, DEFAULT_KEY_BINDINGS);

    expect(noteRow(blocked, 100)).toBe(
      'x synthesize: command exited with code 1   -> p retry  r reply  L see the output'
    );

    expect(note?.spans[0]).toMatchObject({ text: 'x', tone: 'red' });
    expect(note?.spans.find(piece => piece.text === 'p')).toMatchObject({ tone: 'cyan' });
  });

  it('shows the note keys in effect on the tab bar', () => {
    const keys = customKeys({ tabs: { approve: ['g'], reply: ['ctrl+r'] } });

    expect(noteRow(header('awaiting_gate'), 120, keys)).toContain('   -> g approve  ctrl+r reply');
  });

  it('leaves out unbound note keys, and the arrow when none is left', () => {
    const gate = header('awaiting_gate');

    const replyOnly = noteRow(gate, 120, customKeys({ tabs: { approve: [] } }));
    const none = noteRow(gate, 120, customKeys({ tabs: { approve: [], reply: [] } }));

    expect(replyOnly).toBe('... synthesize: answer questions   -> r reply');
    expect(none).toBe('... synthesize: answer questions');
  });

  it("writes a held task's whole note and its keys on a wide terminal", () => {
    const held = buildHeader(heldView(true), tuiTestConfig());

    expect(noteRow(held, 200)).toBe(
      `... synthesize: ${brainstormNote(heldView(true).task)}   -> t talk  H end brainstorm`
    );
  });

  it('shortens the note text and keeps the keys when the line does not fit', () => {
    const held = buildHeader(heldView(true), tuiTestConfig());

    const row = noteRow(held, 80);

    expect(row?.startsWith('... synthesize: Held for a talk')).toBe(true);
    expect(row?.endsWith('...   -> t talk  H end brainstorm')).toBe(true);
    expect(row).toHaveLength(80);
  });

  it('keeps the current clipping when the keys would leave too little room for the text', () => {
    const row = noteRow(header('blocked', { note: 'x'.repeat(300) }), 59);

    expect(row).toBe(`x synthesize: ${'x'.repeat(45)}`);
  });

  it('never repeats the status word or says Waiting on you', () => {
    const lines = headerLines(header('awaiting_gate'), 120, DEFAULT_KEY_BINDINGS).map(lineText).join('\n');

    expect(lines.match(/waiting on you/g)).toHaveLength(1);
    expect(lines).not.toContain('Waiting on you:');
  });
});

describe('stage row with tui.powerline on', () => {
  const blocked = powerlineHeader('blocked', { note: 'command exited with code 1' });

  it('fills each stage and joins different fills with a solid arrow', () => {
    expect(styledRow(blocked, 80)).toEqual([
      [' plan ', 'ink', 'green', false],
      [SOLID_ARROW, 'green', 'red', false],
      [' synthesize ', 'ink', 'red', true],
      [SOLID_ARROW, 'red', 'dim', false],
      [' design ', 'ink', 'dim', false],
      [SOLID_ARROW, 'dim', undefined, false],
      ['  ', 'text', undefined, false],
      [' blocked ', 'ink', 'red', true],
    ]);
  });

  it.each(['ready', 'paused'] as const)('brightens the current stage when its fill is dim: %s', status => {
    expect(styledRow(powerlineHeader(status), 80)).toEqual([
      [' plan ', 'ink', 'green', false],
      [SOLID_ARROW, 'green', 'dim', false],
      [' synthesize ', 'bright', 'dim', true],
      [THIN_ARROW, 'ink', 'dim', false],
      [' design ', 'ink', 'dim', false],
      [SOLID_ARROW, 'dim', undefined, false],
      ['  ', 'text', undefined, false],
      [` ${status} `, 'ink', 'dim', true],
    ]);
  });

  it('draws every stage of a done task green with thin arrows', () => {
    expect(styledRow(powerlineHeader('done', { stage: 'design' }), 80)).toEqual([
      [' plan ', 'ink', 'green', false],
      [THIN_ARROW, 'ink', 'green', false],
      [' synthesize ', 'ink', 'green', false],
      [THIN_ARROW, 'ink', 'green', false],
      [' design ', 'ink', 'green', false],
      [SOLID_ARROW, 'green', undefined, false],
      ['  ', 'text', undefined, false],
      [' done ', 'ink', 'green', true],
    ]);
  });

  it('shows no current stage for a cancelled task', () => {
    expect(styledRow(powerlineHeader('cancelled'), 80)).toEqual([
      [' plan ', 'ink', 'green', false],
      [SOLID_ARROW, 'green', 'dim', false],
      [' synthesize ', 'ink', 'dim', false],
      [THIN_ARROW, 'ink', 'dim', false],
      [' design ', 'ink', 'dim', false],
      [SOLID_ARROW, 'dim', undefined, false],
      ['  ', 'text', undefined, false],
      [' cancelled ', 'ink', 'dim', true],
    ]);
  });

  it.each([
    { width: 40, text: ' plan > synthesize > design >   blocked ' },
    { width: 39, text: ' +1 > synthesize > design >   blocked ' },
    { width: 38, text: ' +1 > synthesize > design >   blocked ' },
    { width: 37, text: ' +1 > synthesize >   blocked ' },
    { width: 29, text: ' +1 > synthesize >   blocked ' },
  ])('falls back as the width shrinks: $width', ({ width, text }) => {
    expect(rowText(blocked, width)).toBe(text);
  });

  it('fills the collapsed count green', () => {
    expect(styledRow(blocked, 38)[0]).toEqual([' +1 ', 'ink', 'green', false]);
  });
});

describe('stage row with tui.powerline off', () => {
  const blocked = header('blocked', { note: 'command exited with code 1' });

  it('fills each stage and puts nothing between different fills', () => {
    expect(styledRow(blocked, 80)).toEqual([
      [' plan ', 'ink', 'green', false],
      [' synthesize ', 'ink', 'red', true],
      [' design ', 'ink', 'dim', false],
      ['  ', 'text', undefined, false],
      [' blocked ', 'ink', 'red', true],
    ]);
  });

  it.each(['ready', 'paused'] as const)('divides a dim current stage from the future ones: %s', status => {
    expect(styledRow(header(status), 80)).toEqual([
      [' plan ', 'ink', 'green', false],
      [' synthesize ', 'bright', 'dim', true],
      [DIVIDER, 'ink', 'dim', false],
      [' design ', 'ink', 'dim', false],
      ['  ', 'text', undefined, false],
      [` ${status} `, 'ink', 'dim', true],
    ]);
  });

  it('divides the green stages of a done task', () => {
    expect(styledRow(header('done', { stage: 'design' }), 80)).toEqual([
      [' plan ', 'ink', 'green', false],
      [DIVIDER, 'ink', 'green', false],
      [' synthesize ', 'ink', 'green', false],
      [DIVIDER, 'ink', 'green', false],
      [' design ', 'ink', 'green', false],
      ['  ', 'text', undefined, false],
      [' done ', 'ink', 'green', true],
    ]);
  });

  it('divides the future stages of a cancelled task', () => {
    expect(styledRow(header('cancelled'), 80)).toEqual([
      [' plan ', 'ink', 'green', false],
      [' synthesize ', 'ink', 'dim', false],
      [DIVIDER, 'ink', 'dim', false],
      [' design ', 'ink', 'dim', false],
      ['  ', 'text', undefined, false],
      [' cancelled ', 'ink', 'dim', true],
    ]);
  });

  it.each([
    { width: 37, text: ' plan  synthesize  design    blocked ' },
    { width: 36, text: ' +1  synthesize  design    blocked ' },
    { width: 35, text: ' +1  synthesize  design    blocked ' },
    { width: 34, text: ' +1  synthesize    blocked ' },
    { width: 27, text: ' +1  synthesize    blocked ' },
    { width: 26, text: ' +1  synthesize    blocked' },
  ])('falls back as the width shrinks: $width', ({ width, text }) => {
    expect(rowText(blocked, width)).toBe(text);
  });

  it.each(STATUSES)('draws no private use character at any width: %s', status => {
    const built = header(status);

    for (let width = 0; width <= 80; width += 1) {
      const text = headerLines(built, width, DEFAULT_KEY_BINDINGS).map(lineText).join('\n');

      expect(text).not.toMatch(PRIVATE_USE);
    }
  });
});

describe.each([
  { style: 'on', build: powerlineHeader, narrowest: 29 },
  { style: 'off', build: header, narrowest: 27 },
])('line widths with tui.powerline $style', ({ build, narrowest }) => {
  const long = build('blocked', { note: 'x'.repeat(300) });

  it('fits every line to every width', () => {
    for (let width = 0; width <= 60; width += 1) {
      for (const line of headerLines(long, width, DEFAULT_KEY_BINDINGS)) {
        expect(lineText(line).length).toBeLessThanOrEqual(width);
      }
    }
  });

  it('clips the shortest row once nothing more can be dropped', () => {
    expect(rowText(long, 20)).toBe(rowText(long, narrowest).slice(0, 20));
  });
});
