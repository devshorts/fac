import type { ConfiguredWorkflow } from '../../config/schema.js';
import type { TaskView } from '../../engine/engine-contracts.js';
import type { TaskStatus } from '../../tasks/task-state.js';
import type { KeyBindingSet } from '../key-binding-set.js';
import type { KeyAction } from '../key-bindings.js';
import type { HeaderRows } from '../screen-layout.js';
import type { Tone } from '../text/theme.js';

import { hasCurrentStageSession } from '../../engine/driver/stage/stage-session.js';
import { brainstormNote, brainstormSuffix } from '../../views/brainstorm-text.js';
import { lastNoteLine } from '../../views/last-note-line.js';
import {
  gateKeyFile,
  noChangeEnding,
  stagePersonas,
  waitingLabel,
  waitReasonLabel,
  workingLabel,
} from '../../views/task-labels.js';
import { type StageProgress, stageStates } from '../../views/task-stages.js';
import { span, type Span, spansWidth, type StyledLine } from '../text/styled-text.js';
import { clipSpans, truncateSpans } from '../text/word-wrap.js';

/** ASCII only. */
export type StatusGlyph = '...' | '+' | 'x';

export interface NoteKey {
  readonly action: KeyAction;
  readonly label: string;
}

export interface HeaderNote {
  readonly glyph: StatusGlyph;
  /** One line: `<stage>: <text>`, or why a done task needed no change; never repeats the status word. */
  readonly text: string;
  readonly keys: readonly NoteKey[];
}

export interface TaskViewHeader {
  readonly id: string;
  readonly title: string;
  /** Every workflow stage in config order; all 'done' when status is done, none 'current' when cancelled or split. */
  readonly stages: readonly StageProgress[];
  /** Join the stages with powerline arrows instead of plain dividers. */
  readonly powerline: boolean;
  /** The pill word, e.g. "blocked", "waiting on you", "waiting for a slot", "running (stale)", "running (brainstorm)". */
  readonly status: string;
  /** red blocked/failed, yellow awaiting_gate/brainstorming, cyan running, green done, dim awaiting_tasks/paused/ready/cancelled/split and waiting for a slot. */
  readonly statusTone: Tone;
  /**
   * undefined unless the task waits for the person, for other tasks or for a slot, has stopped, ended because it needed no
   * change, or runs a stage of several personas.
   */
  readonly note: HeaderNote | undefined;
}

const PILL_WORDS: Record<TaskStatus, string> = {
  ready: 'ready',
  running: 'running',
  awaiting_gate: 'waiting on you',
  awaiting_tasks: 'waiting on tasks',
  brainstorming: 'brainstorming',
  paused: 'paused',
  blocked: 'blocked',
  failed: 'failed',
  done: 'done',
  cancelled: 'cancelled',
  split: 'split',
};

const STATUS_TONES: Record<TaskStatus, Tone> = {
  ready: 'dim',
  running: 'cyan',
  awaiting_gate: 'yellow',
  awaiting_tasks: 'dim',
  brainstorming: 'yellow',
  paused: 'dim',
  blocked: 'red',
  failed: 'red',
  done: 'green',
  cancelled: 'dim',
  split: 'dim',
};

const RETRY_ACTIONS: readonly NoteKey[] = [
  { action: 'pause', label: 'retry' },
  { action: 'reply', label: 'reply' },
  { action: 'show-log', label: 'see the output' },
];

const GATE_ACTIONS: readonly NoteKey[] = [
  { action: 'approve', label: 'approve' },
  { action: 'reply', label: 'reply' },
];

const SLOT_WAIT_PILL = 'waiting for a slot';

const STALE_ACTIONS: readonly NoteKey[] = [
  { action: 'talk', label: 'talk' },
  { action: 'stop', label: 'stop' },
];

const END_BRAINSTORM: NoteKey = { action: 'toggle-brainstorm', label: 'end brainstorm' };

/** The note text keeps at least these columns before the keys are cut instead. */
const MIN_NOTE_TEXT_COLUMNS = 20;

const PILL_GAP = '  ';
const KEY_GAP = '  ';
const KEYS_ARROW = '   -> ';

/** Powerline glyphs: the terminal font must have them. */
const SOLID_ARROW = '\ue0b0';
const THIN_ARROW = '\ue0b1';

const PLAIN_DIVIDER = '\u2502';

/** Who still works, at a stage with several personas for the task's size. */
function groupNote(view: TaskView, config: ConfiguredWorkflow): HeaderNote | undefined {
  const text = workingLabel(view);
  if (text === undefined || stagePersonas(config, view.task).length < 2) {
    return undefined;
  }

  return { glyph: '...', text, keys: [] };
}

/** How to talk with the agent of a held task and how to end the talk. */
function heldNote({ task }: TaskView): HeaderNote | undefined {
  const text = brainstormNote(task);
  if (text === undefined) {
    return undefined;
  }
  const talk: readonly NoteKey[] = hasCurrentStageSession(task) ? [{ action: 'talk', label: 'talk' }] : [];

  return { glyph: '...', text, keys: [...talk, END_BRAINSTORM] };
}

/** What the note says about the stage; undefined when the task has nothing to say. */
function noteAbout(view: TaskView, config: ConfiguredWorkflow): HeaderNote | undefined {
  const { status, stage, note } = view.task;
  if (view.stale) {
    return { glyph: '...', text: 'driver stopped', keys: STALE_ACTIONS };
  }
  const waitReason = waitReasonLabel(view);
  if (view.waitsForSlot && waitReason !== undefined) {
    return { glyph: '...', text: waitReason, keys: [] };
  }

  switch (status) {
    case 'awaiting_gate': {
      const text = waitingLabel(view, gateKeyFile(config, stage)) ?? `approve ${stage}`;

      return { glyph: '...', text, keys: GATE_ACTIONS };
    }
    case 'paused':
      return { glyph: '...', text: lastNoteLine(note) ?? 'on hold', keys: [{ action: 'pause', label: 'resume' }] };
    case 'blocked':
      return { glyph: 'x', text: lastNoteLine(note) ?? 'needs you', keys: RETRY_ACTIONS };
    case 'failed':
      return { glyph: 'x', text: lastNoteLine(note) ?? 'did not pass', keys: RETRY_ACTIONS };
    case 'awaiting_tasks':
      return waitReason === undefined
        ? undefined
        : { glyph: '...', text: waitReason, keys: [{ action: 'pause', label: 'pause' }] };
    case 'running':
      return groupNote(view, config);
    case 'brainstorming':
      return heldNote(view);
    case 'cancelled':
    case 'done':
    case 'ready':
    case 'split':
      return undefined;
  }
}

function headerNote(view: TaskView, config: ConfiguredWorkflow): HeaderNote | undefined {
  const ending = noChangeEnding(view.task);
  if (ending !== undefined) {
    return { glyph: '+', text: ending, keys: [] };
  }
  const note = noteAbout(view, config);

  return note === undefined ? undefined : { ...note, text: `${view.task.stage}: ${note.text}` };
}

function pillText({ stale, task, waitsForSlot }: TaskView): string {
  const word = waitsForSlot ? SLOT_WAIT_PILL : PILL_WORDS[task.status];

  return `${word}${stale ? ' (stale)' : ''}${brainstormSuffix(task)}`;
}

export function buildHeader(view: TaskView, config: ConfiguredWorkflow): TaskViewHeader {
  const { task } = view;

  return {
    id: task.id,
    title: task.title,
    stages: stageStates(
      config.workflow.stages.map(stage => stage.name),
      task
    ),
    powerline: config.workflow.tui.powerline,
    status: pillText(view),
    statusTone: view.waitsForSlot ? 'dim' : STATUS_TONES[task.status],
    note: headerNote(view, config),
  };
}

function titleLine(header: TaskViewHeader, width: number): StyledLine {
  return { spans: clipSpans([span(`${header.id}  ${header.title}`, 'bright', { bold: true })], width) };
}

type StripSegment = {
  /** Without the padding spaces. */
  readonly text: string;
  readonly fill: Tone;
  readonly textTone: Tone;
  readonly bold: boolean;
};

function segmentFor(stage: StageProgress, statusTone: Tone): StripSegment {
  if (stage.state === 'done') {
    return { text: stage.name, fill: 'green', textTone: 'ink', bold: false };
  }
  if (stage.state === 'current') {
    // A dim status fill matches the future stages, so bright text sets the current one apart.
    const textTone = statusTone === 'dim' ? 'bright' : 'ink';

    return { text: stage.name, fill: statusTone, textTone, bold: true };
  }

  return { text: stage.name, fill: 'dim', textTone: 'ink', bold: false };
}

/** The arrow after a segment; `nextFill` is undefined after the last one. */
function arrowSpan(fill: Tone, nextFill: Tone | undefined): Span {
  if (nextFill === undefined) {
    return span(SOLID_ARROW, fill);
  }
  if (nextFill === fill) {
    return span(THIN_ARROW, 'ink', { background: fill });
  }

  return span(SOLID_ARROW, fill, { background: nextFill });
}

/** A divider between two segments with the same fill; elsewhere the change of fill is the boundary. */
function dividerSpans(fill: Tone, nextFill: Tone | undefined): Span[] {
  return nextFill === fill ? [span(PLAIN_DIVIDER, 'ink', { background: fill })] : [];
}

/** Each segment as ` text ` on its fill, followed by its join. */
function segmentSpans(segments: readonly StripSegment[], powerline: boolean): Span[] {
  return segments.flatMap(({ text, fill, textTone, bold }, index) => {
    const nextFill = segments[index + 1]?.fill;
    const join = powerline ? [arrowSpan(fill, nextFill)] : dividerSpans(fill, nextFill);

    return [span(` ${text} `, textTone, { background: fill, bold }), ...join];
  });
}

function stripSpans(segments: readonly StripSegment[], header: TaskViewHeader): Span[] {
  const pill = span(` ${header.status} `, 'ink', { background: header.statusTone, bold: true });

  return [...segmentSpans(segments, header.powerline), span(PILL_GAP, 'text'), pill];
}

/** The full strip, then with the leading done stages collapsed to `+<n>`, then with future stages dropped from the end. */
function stripCandidates(header: TaskViewHeader): StripSegment[][] {
  const segments = header.stages.map(stage => segmentFor(stage, header.statusTone));
  const doneCount = header.stages.filter(stage => stage.state === 'done').length;
  const doneSegment: StripSegment = { text: `+${doneCount}`, fill: 'green', textTone: 'ink', bold: false };
  const collapsed = doneCount > 0 ? [doneSegment, ...segments.slice(doneCount)] : segments;
  const futureCount = header.stages.filter(stage => stage.state === 'future').length;

  const trimmed = Array.from({ length: futureCount }, (_, dropped) =>
    collapsed.slice(0, collapsed.length - dropped - 1)
  );

  return [segments, collapsed, ...trimmed];
}

function stageStripLine(header: TaskViewHeader, width: number): StyledLine {
  const candidates = stripCandidates(header).map(segments => stripSpans(segments, header));
  const fitting = candidates.find(spans => spansWidth(spans) <= width) ?? candidates.at(-1) ?? [];

  return { spans: clipSpans(fitting, width) };
}

/** The note's keys on the tab bar, where the task view opens; unbound actions are left out. */
function keySpans(noteKeys: readonly NoteKey[], keys: KeyBindingSet): Span[] {
  const bound = noteKeys.flatMap(({ action, label }) => {
    const key = keys.keyText(action, 'tabs');

    return key === undefined ? [] : [{ key, label }];
  });

  if (bound.length === 0) {
    return [];
  }

  const entries = bound.flatMap((entry, index) => [
    ...(index > 0 ? [span(KEY_GAP, 'text')] : []),
    span(entry.key, 'cyan'),
    span(` ${entry.label}`, 'text'),
  ]);

  return [span(KEYS_ARROW, 'dim'), ...entries];
}

/** The glyph, the text and the keys; a line too wide loses the end of its text first, while enough of the text stays. */
function noteLine(note: HeaderNote, tone: Tone, request: { keys: KeyBindingSet; width: number }): StyledLine {
  const text = [span(note.glyph, tone), span(` ${note.text}`, 'text')];
  const keySpansOfNote = keySpans(note.keys, request.keys);
  const textColumns = request.width - spansWidth(keySpansOfNote);
  if (textColumns < MIN_NOTE_TEXT_COLUMNS) {
    return { spans: [...text, ...keySpansOfNote] };
  }

  return { spans: [...truncateSpans(text, textColumns), ...keySpansOfNote] };
}

/** Rows that headerLines fills. */
export function headerRows({ note }: TaskViewHeader): HeaderRows {
  return note === undefined ? 2 : 3;
}

/** Title, stage strip with the status pill, and the note line when there is one, each fitted to `width`. */
export function headerLines(
  header: TaskViewHeader,
  width: number,
  keys: KeyBindingSet
): [StyledLine, StyledLine, ...StyledLine[]] {
  const { note, statusTone } = header;
  const noteLines = note === undefined ? [] : [noteLine(note, statusTone, { keys, width })];

  return [
    titleLine(header, width),
    stageStripLine(header, width),
    ...noteLines.map(({ spans }) => ({ spans: clipSpans(spans, width) })),
  ];
}
