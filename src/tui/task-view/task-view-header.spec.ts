import { describe, expect, it } from 'vitest';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { TaskStatus } from '../../tasks/task-state.js';

import { taskView, tuiTestConfig } from '../../testing/fake-factory-app.js';
import { customKeys } from '../../testing/key-overrides.js';
import { TastingWorkflow } from '../../testing/tasting-workflow.js';
import { DEFAULT_KEY_BINDINGS } from '../key-binding-set.js';
import { lineText } from '../text/styled-text.js';
import { buildHeader, headerLines, type TaskViewHeader } from './task-view-header.js';

function viewAt(status: TaskStatus, options: { stage?: string; note?: string; stale?: boolean } = {}): TaskView {
  const view = taskView('T-001', { status, stage: options.stage ?? 'synthesize', stale: options.stale });

  return { ...view, task: { ...view.task, note: options.note } };
}

function header(status: TaskStatus, options: { stage?: string; note?: string; stale?: boolean } = {}): TaskViewHeader {
  return buildHeader(viewAt(status, options), tuiTestConfig());
}

describe('buildHeader', () => {
  it.each([
    {
      status: 'running' as const,
      pill: 'running',
      tone: 'cyan',
      glyph: '...',
      text: 'synthesize: synthesizer working',
      keys: ['t talk', 's stop'],
    },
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
    {
      status: 'ready' as const,
      pill: 'ready',
      tone: 'dim',
      glyph: '...',
      text: 'synthesize: not started',
      keys: ['p start'],
    },
    {
      status: 'done' as const,
      pill: 'done',
      tone: 'green',
      glyph: '+',
      text: 'synthesize: all stages complete',
      keys: [],
    },
    {
      status: 'cancelled' as const,
      pill: 'cancelled',
      tone: 'dim',
      glyph: '-',
      text: 'synthesize: cancelled',
      keys: [],
    },
  ])('$status', ({ status, pill, tone, glyph, text, keys }) => {
    const built = header(status);

    expect(built.status).toBe(pill);
    expect(built.statusTone).toBe(tone);
    expect(built.note.glyph).toBe(glyph);
    expect(built.note.text).toBe(text);

    expect(built.note.keys.map(key => `${DEFAULT_KEY_BINDINGS.keyText(key.action, 'tabs')} ${key.label}`)).toEqual(
      keys
    );
  });

  it('says working at a stage that runs several personas', () => {
    const built = buildHeader(viewAt('running', { stage: 'taste' }), new TastingWorkflow().config());

    expect(built.note.text).toBe('taste: working');
  });

  it.each(['running', 'awaiting_gate', 'blocked', 'paused', 'ready'] as const)(
    'reads the %s note keys from the key table',
    status => {
      const built = header(status);

      const note = lineText(headerLines(built, 200, DEFAULT_KEY_BINDINGS)[2]);

      expect(built.note.keys.length).toBeGreaterThan(0);

      for (const key of built.note.keys) {
        expect(note).toContain(`${DEFAULT_KEY_BINDINGS.keyText(key.action, 'tabs')} ${key.label}`);
      }
    }
  );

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
    expect(header('blocked', { note: 'first try failed\ncommand exited with code 1\n\n' }).note.text).toBe(
      'synthesize: command exited with code 1'
    );
  });

  it('says the driver stopped and keeps the stale mark in the pill', () => {
    const built = header('running', { stale: true, note: 'working on it' });

    expect(built.status).toBe('running (stale)');
    expect(built.note.text).toBe('synthesize: driver stopped');
  });

  it('names what the gate waits for instead of the engine gate note', () => {
    expect(
      header('awaiting_gate', { stage: 'design', note: 'Approve or reply to continue past design' }).note.text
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

  it('colours the stage strip and fills the status pill', () => {
    const [, strip] = headerLines(blocked, 80, DEFAULT_KEY_BINDINGS);

    expect(lineText(strip)).toBe('plan  synthesize  design   blocked ');
    expect(strip.spans.find(piece => piece.text === 'plan')).toMatchObject({ tone: 'green' });
    expect(strip.spans.find(piece => piece.text === 'synthesize')).toMatchObject({ tone: 'red', bold: true });
    expect(strip.spans.find(piece => piece.text === 'design')).toMatchObject({ tone: 'dim' });

    expect(strip.spans.find(piece => piece.text === ' blocked ')).toMatchObject({
      tone: 'ink',
      background: 'red',
      bold: true,
    });
  });

  it('collapses the leading done stages when the strip is too wide', () => {
    const [, strip] = headerLines(blocked, 34, DEFAULT_KEY_BINDINGS);

    expect(lineText(strip)).toBe('+1  synthesize  design   blocked ');
    expect(strip.spans[0]).toMatchObject({ text: '+1', tone: 'green' });
  });

  it('drops future stages before it would cut the pill', () => {
    const [, strip] = headerLines(blocked, 26, DEFAULT_KEY_BINDINGS);

    expect(lineText(strip)).toBe('+1  synthesize   blocked ');
  });

  it('writes the glyph, the note and the next keys', () => {
    const [, , note] = headerLines(blocked, 100, DEFAULT_KEY_BINDINGS);

    expect(lineText(note)).toBe('x synthesize: command exited with code 1   -> p retry  r reply  L see the output');
    expect(note.spans[0]).toMatchObject({ text: 'x', tone: 'red' });
    expect(note.spans.find(piece => piece.text === 'p')).toMatchObject({ tone: 'cyan' });
  });

  it('leaves the arrow out when there are no keys', () => {
    expect(lineText(headerLines(header('done'), 80, DEFAULT_KEY_BINDINGS)[2])).toBe(
      '+ synthesize: all stages complete'
    );
  });

  it('shows the note keys in effect on the tab bar', () => {
    const keys = customKeys({ tabs: { approve: ['g'], reply: ['ctrl+r'] } });

    expect(lineText(headerLines(header('awaiting_gate'), 120, keys)[2])).toContain('   -> g approve  ctrl+r reply');
  });

  it('leaves out unbound note keys, and the arrow when none is left', () => {
    const gate = header('awaiting_gate');

    const replyOnly = lineText(headerLines(gate, 120, customKeys({ tabs: { approve: [] } }))[2]);
    const none = lineText(headerLines(gate, 120, customKeys({ tabs: { approve: [], reply: [] } }))[2]);

    expect(replyOnly).toBe('... synthesize: answer questions   -> r reply');
    expect(none).toBe('... synthesize: answer questions');
  });

  it('never repeats the status word or says Waiting on you', () => {
    const lines = headerLines(header('awaiting_gate'), 120, DEFAULT_KEY_BINDINGS).map(lineText).join('\n');

    expect(lines.match(/waiting on you/g)).toHaveLength(1);
    expect(lines).not.toContain('Waiting on you:');
  });

  it('fits every line to the width', () => {
    const long = header('blocked', { note: 'x'.repeat(300) });

    expect(headerLines(long, 30, DEFAULT_KEY_BINDINGS).every(line => lineText(line).length <= 30)).toBe(true);
  });
});
