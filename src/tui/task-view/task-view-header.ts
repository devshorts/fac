import type { FactoryConfig } from '../../config/schema.js';
import type { TaskView } from '../../engine/engine-contracts.js';
import type { TaskStatus } from '../../tasks/task-state.js';
import type { KeyBindingSet } from '../key-binding-set.js';
import type { KeyAction } from '../key-bindings.js';
import type { Tone } from '../text/theme.js';

import { gateKeyFile, stagePersona, waitingLabel } from '../../views/task-labels.js';
import { type StageProgress, stageStates } from '../../views/task-stages.js';
import { span, type Span, spansWidth, type StyledLine } from '../text/styled-text.js';
import { clipSpans } from '../text/word-wrap.js';

/** ASCII only. */
export type StatusGlyph = '+' | '-' | '...' | 'x';

export interface NoteKey {
  readonly action: KeyAction;
  readonly label: string;
}

export interface TaskViewHeader {
  readonly id: string;
  readonly title: string;
  /** Every workflow stage in config order; all 'done' when status is done, none 'current' when cancelled. */
  readonly stages: readonly StageProgress[];
  /** Join the stages with powerline arrows instead of plain dividers. */
  readonly powerline: boolean;
  /** The pill word, e.g. "blocked", "waiting on you", "running (stale)". */
  readonly status: string;
  /** red blocked/failed, yellow awaiting_gate, cyan running, green done, dim paused/ready/cancelled. */
  readonly statusTone: Tone;
  readonly note: {
    readonly glyph: StatusGlyph;
    /** `<stage>: <text>`, one line; never repeats the status word. */
    readonly text: string;
    readonly keys: readonly NoteKey[];
  };
}

type WorkflowConfig = Pick<FactoryConfig, 'personas' | 'workflow'>;

const PILL_WORDS: Record<TaskStatus, string> = {
  ready: 'ready',
  running: 'running',
  awaiting_gate: 'waiting on you',
  paused: 'paused',
  blocked: 'blocked',
  failed: 'failed',
  done: 'done',
  cancelled: 'cancelled',
};

const STATUS_TONES: Record<TaskStatus, Tone> = {
  ready: 'dim',
  running: 'cyan',
  awaiting_gate: 'yellow',
  paused: 'dim',
  blocked: 'red',
  failed: 'red',
  done: 'green',
  cancelled: 'dim',
};

const RETRY_ACTIONS: readonly NoteKey[] = [
  { action: 'pause', label: 'retry' },
  { action: 'reply', label: 'reply' },
  { action: 'show-log', label: 'see the output' },
];

/** The pause action starts, resumes and retries, so each status names its own label for it. */
const NOTE_ACTIONS: Record<TaskStatus, readonly NoteKey[]> = {
  ready: [{ action: 'pause', label: 'start' }],
  running: [
    { action: 'talk', label: 'talk' },
    { action: 'stop', label: 'stop' },
  ],
  awaiting_gate: [
    { action: 'approve', label: 'approve' },
    { action: 'reply', label: 'reply' },
  ],
  paused: [{ action: 'pause', label: 'resume' }],
  blocked: RETRY_ACTIONS,
  failed: RETRY_ACTIONS,
  done: [],
  cancelled: [],
};

const FALLBACK_TEXT: Record<Exclude<TaskStatus, 'awaiting_gate' | 'running'>, string> = {
  ready: 'not started',
  paused: 'on hold',
  blocked: 'needs you',
  failed: 'did not pass',
  done: 'all stages complete',
  cancelled: 'cancelled',
};

const PILL_GAP = '  ';
const KEY_GAP = '  ';
const KEYS_ARROW = '   -> ';

/** Powerline glyphs: the terminal font must have them. */
const SOLID_ARROW = '\ue0b0';
const THIN_ARROW = '\ue0b1';

const PLAIN_DIVIDER = '\u2502';

function lastNoteLine(note: string | undefined): string | undefined {
  return note
    ?.split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .at(-1);
}

function noteText(view: TaskView, config: WorkflowConfig): string {
  const { task } = view;
  if (view.stale) {
    return 'driver stopped';
  }
  if (task.status === 'awaiting_gate') {
    return waitingLabel(view, gateKeyFile(config, task.stage)) ?? `approve ${task.stage}`;
  }
  const fromNote = lastNoteLine(task.note);
  if (fromNote !== undefined) {
    return fromNote;
  }
  if (task.status === 'running') {
    const persona = stagePersona(config, task.stage);

    return persona === undefined ? 'working' : `${persona.persona} working`;
  }

  return FALLBACK_TEXT[task.status];
}

function statusGlyph(status: TaskStatus): StatusGlyph {
  if (status === 'done') {
    return '+';
  }
  if (status === 'cancelled') {
    return '-';
  }

  return status === 'blocked' || status === 'failed' ? 'x' : '...';
}

export function buildHeader(view: TaskView, config: WorkflowConfig): TaskViewHeader {
  const { task } = view;

  return {
    id: task.id,
    title: task.title,
    stages: stageStates(
      config.workflow.stages.map(stage => stage.name),
      task
    ),
    powerline: config.workflow.tui.powerline,
    status: view.stale ? `${PILL_WORDS[task.status]} (stale)` : PILL_WORDS[task.status],
    statusTone: STATUS_TONES[task.status],
    note: {
      glyph: statusGlyph(task.status),
      text: `${task.stage}: ${noteText(view, config)}`,
      keys: NOTE_ACTIONS[task.status],
    },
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

function noteLine(header: TaskViewHeader, width: number, keys: KeyBindingSet): StyledLine {
  const { note } = header;
  const spans = [span(note.glyph, header.statusTone), span(` ${note.text}`, 'text'), ...keySpans(note.keys, keys)];

  return { spans: clipSpans(spans, width) };
}

/** Title, stage strip with the status pill, and the note line, each fitted to `width`. */
export function headerLines(
  header: TaskViewHeader,
  width: number,
  keys: KeyBindingSet
): [StyledLine, StyledLine, StyledLine] {
  return [titleLine(header, width), stageStripLine(header, width), noteLine(header, width, keys)];
}
