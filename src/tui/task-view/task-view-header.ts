import type { FactoryConfig } from '../../config/schema.js';
import type { TaskView } from '../../engine/engine-contracts.js';
import type { TaskStatus } from '../../tasks/task-state.js';
import { gateKeyFile, stagePersona, waitingLabel } from '../../views/task-labels.js';
import { keyText, type KeyAction } from '../key-bindings.js';
import { span, spansWidth, type Span, type StyledLine } from '../text/styled-text.js';
import type { Tone } from '../text/theme.js';
import { clipSpans } from '../text/word-wrap.js';

export type StageState = 'done' | 'current' | 'future';
export interface StageChip {
  readonly name: string;
  readonly state: StageState;
}

/** ASCII only. */
export type StatusGlyph = '+' | 'x' | '-' | '...';

export interface NoteKey {
  readonly action: KeyAction;
  /** keyText(action). */
  readonly key: string;
  readonly label: string;
}

export interface TaskViewHeader {
  readonly id: string;
  readonly title: string;
  /** Every workflow stage in config order; all 'done' when status is done, none 'current' when cancelled. */
  readonly stages: readonly StageChip[];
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

type WorkflowConfig = Pick<FactoryConfig, 'workflow' | 'personas'>;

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

type NoteAction = Omit<NoteKey, 'key'>;

const RETRY_ACTIONS: readonly NoteAction[] = [
  { action: 'pause', label: 'retry' },
  { action: 'reply', label: 'reply' },
  { action: 'show-log', label: 'see the output' },
];

/** The pause action starts, resumes and retries, so each status names its own label for it. */
const NOTE_ACTIONS: Record<TaskStatus, readonly NoteAction[]> = {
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

function noteKeys(status: TaskStatus): NoteKey[] {
  return NOTE_ACTIONS[status].map((entry) => ({ ...entry, key: keyText(entry.action) }));
}

const FALLBACK_TEXT: Record<Exclude<TaskStatus, 'running' | 'awaiting_gate'>, string> = {
  ready: 'not started',
  paused: 'on hold',
  blocked: 'needs you',
  failed: 'did not pass',
  done: 'all stages complete',
  cancelled: 'cancelled',
};

const PILL_GAP = '  ';
const STAGE_GAP = '  ';
const KEY_GAP = '  ';
const KEYS_ARROW = '   -> ';

function stageChips(view: TaskView, config: WorkflowConfig): StageChip[] {
  const names = config.workflow.stages.map((stage) => stage.name);
  const current = names.indexOf(view.task.stage);
  return names.map((name, index) => {
    if (view.task.status === 'done' || index < current) return { name, state: 'done' };
    return { name, state: index === current && view.task.status !== 'cancelled' ? 'current' : 'future' };
  });
}

function lastNoteLine(note: string | undefined): string | undefined {
  return note
    ?.split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .at(-1);
}

function noteText(view: TaskView, config: WorkflowConfig): string {
  const { task } = view;
  if (view.stale) return 'driver stopped';
  if (task.status === 'awaiting_gate') {
    return waitingLabel(view, gateKeyFile(config, task.stage)) ?? `approve ${task.stage}`;
  }
  const fromNote = lastNoteLine(task.note);
  if (fromNote !== undefined) return fromNote;
  if (task.status === 'running') {
    const persona = stagePersona(config, task.stage);
    return persona === undefined ? 'working' : `${persona.persona} working`;
  }
  return FALLBACK_TEXT[task.status];
}

function statusGlyph(status: TaskStatus): StatusGlyph {
  if (status === 'done') return '+';
  if (status === 'cancelled') return '-';
  return status === 'blocked' || status === 'failed' ? 'x' : '...';
}

export function buildHeader(view: TaskView, config: WorkflowConfig): TaskViewHeader {
  const { task } = view;
  return {
    id: task.id,
    title: task.title,
    stages: stageChips(view, config),
    status: view.stale ? `${PILL_WORDS[task.status]} (stale)` : PILL_WORDS[task.status],
    statusTone: STATUS_TONES[task.status],
    note: {
      glyph: statusGlyph(task.status),
      text: `${task.stage}: ${noteText(view, config)}`,
      keys: noteKeys(task.status),
    },
  };
}

function titleLine(header: TaskViewHeader, width: number): StyledLine {
  return { spans: clipSpans([span(`${header.id}  ${header.title}`, 'bright', { bold: true })], width) };
}

type StripChip = { readonly text: string; readonly tone: Tone; readonly bold: boolean };

function chipFor(stage: StageChip, statusTone: Tone): StripChip {
  if (stage.state === 'done') return { text: stage.name, tone: 'green', bold: false };
  if (stage.state === 'current') return { text: stage.name, tone: statusTone, bold: true };
  return { text: stage.name, tone: 'dim', bold: false };
}

function stripSpans(chips: readonly StripChip[], header: TaskViewHeader): Span[] {
  const stageSpans = chips.flatMap((chip, index) => [
    ...(index > 0 ? [span(STAGE_GAP, 'text')] : []),
    span(chip.text, chip.tone, chip.bold ? { bold: true } : {}),
  ]);
  const pill = span(` ${header.status} `, 'ink', { background: header.statusTone, bold: true });
  return [...stageSpans, span(PILL_GAP, 'text'), pill];
}

/** The full strip, then with the leading done stages collapsed to `+<n>`, then with future stages dropped from the end. */
function stripCandidates(header: TaskViewHeader): StripChip[][] {
  const chips = header.stages.map((stage) => chipFor(stage, header.statusTone));
  const doneCount = header.stages.filter((stage) => stage.state === 'done').length;
  const doneChip: StripChip = { text: `+${doneCount}`, tone: 'green', bold: false };
  const collapsed = doneCount > 0 ? [doneChip, ...chips.slice(doneCount)] : chips;
  const futureCount = header.stages.filter((stage) => stage.state === 'future').length;
  const trimmed = Array.from({ length: futureCount }, (_, dropped) => collapsed.slice(0, collapsed.length - dropped - 1));
  return [chips, collapsed, ...trimmed];
}

function stageStripLine(header: TaskViewHeader, width: number): StyledLine {
  const candidates = stripCandidates(header).map((chips) => stripSpans(chips, header));
  const fitting = candidates.find((spans) => spansWidth(spans) <= width) ?? candidates.at(-1) ?? [];
  return { spans: clipSpans(fitting, width) };
}

function keySpans(keys: readonly NoteKey[]): Span[] {
  if (keys.length === 0) return [];
  const entries = keys.flatMap((entry, index) => [
    ...(index > 0 ? [span(KEY_GAP, 'text')] : []),
    span(entry.key, 'cyan'),
    span(` ${entry.label}`, 'text'),
  ]);
  return [span(KEYS_ARROW, 'dim'), ...entries];
}

function noteLine(header: TaskViewHeader, width: number): StyledLine {
  const { note } = header;
  const spans = [span(note.glyph, header.statusTone), span(` ${note.text}`, 'text'), ...keySpans(note.keys)];
  return { spans: clipSpans(spans, width) };
}

/** Title, stage strip with the status pill, and the note line, each fitted to `width`. */
export function headerLines(header: TaskViewHeader, width: number): [StyledLine, StyledLine, StyledLine] {
  return [titleLine(header, width), stageStripLine(header, width), noteLine(header, width)];
}
