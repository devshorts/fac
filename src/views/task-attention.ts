import { Lexer, type Token } from 'marked';

import type { TaskView } from '../engine/engine-contracts.js';
import type { EndedDependencies } from '../engine/tasks/view/task-view.js';
import type { StageHold } from '../queue/stage-holds.js';
import type { ArtifactSource } from './task-artifacts.js';

import { parseRebaseConflict } from '../engine/driver/branches/rebase-conflict.js';
import { BLOCKED_PREFIX } from '../engine/signals/blocked-report.js';
import { sectionTokens } from '../markdown/section-tokens.js';
import { commandLogStderr } from '../runners/log-format.js';
import { describeGateProblem, type GateQuestions, readGateQuestions } from '../tasks/gate-questions.js';
import { hasFacGateNote, isStopped, type StoppedStatus } from '../tasks/task-state.js';
import { awaitedOf } from './task-labels.js';

export const FINDINGS_LINES = 5;
export const STDERR_LINES = 5;

const FINDINGS_HEADING = 'findings';

export interface FileFindings {
  readonly file: string;
  /** At most FINDINGS_LINES, never empty. */
  readonly lines: readonly string[];
}

/** What the failing stage left behind that explains the failure. */
export type FailureEvidence =
  | { readonly kind: 'conflicts'; readonly files: readonly string[] }
  /** Never empty; in stageMarkdown order. */
  | { readonly kind: 'findings'; readonly files: readonly FileFindings[] }
  | { readonly kind: 'none' }
  | { readonly kind: 'stderr'; readonly lines: readonly string[] };

/** Why a task needs the person, or waits for other tasks or a slot, if it does. */
export type Attention =
  /** ready, running, paused, done, cancelled or split, or awaiting_tasks with no open dependency and no hold. */
  | { readonly kind: 'none' }
  /** awaiting_tasks with an open dependency. ended lists the ones in waitsFor that will never be done. */
  | { readonly kind: 'dependencies'; readonly waitsFor: readonly string[]; readonly ended: EndedDependencies }
  /** awaiting_tasks because another task keeps it out of `stage`. */
  | { readonly kind: 'held'; readonly hold: StageHold; readonly stage: string }
  /** Answered or resumed, and goes on once a slot is free. */
  | { readonly kind: 'slot' }
  /** Status running, but no live driver holds the lock. */
  | { readonly kind: 'stale' }
  | {
      readonly kind: 'stopped';
      readonly status: StoppedStatus;
      readonly stage: string;
      readonly loops: number;
      /** task.note, else `<stage> <status>`. */
      readonly reason: string;
      readonly evidence: FailureEvidence;
    }
  | {
      readonly kind: 'gate';
      readonly stage: string;
      readonly gate: GateQuestions;
      /** task.note when hasFacGateNote, for example for a size cap. */
      readonly note?: string;
    }
  | {
      readonly kind: 'gate-unread';
      readonly stage: string;
      /** describeGateProblem of the gate.json read. */
      readonly problem: string;
      readonly note: string | undefined;
    };

export interface AttentionSources {
  readonly view: TaskView;
  /** stageMarkdownFiles(config, task.stage) that exist, in order, with their text. */
  readonly stageMarkdown: readonly ArtifactSource[];
  /** Raw JSONL lines of the latest command run of task.stage; [] when none. */
  readonly commandLog: readonly string[];
  /** gate.json text; undefined when missing. */
  readonly gateJson: string | undefined;
}

function nonBlankLines(tokens: readonly Token[]): string[] {
  return tokens
    .flatMap(token => token.raw.split('\n'))
    .map(line => line.trim())
    .filter(line => line.length > 0);
}

/** First `max` non-blank lines under the first `## Findings` heading, up to the next heading of depth <= 2. */
export function findingsLines(markdown: string, max: number): string[] | undefined {
  const section = sectionTokens(Lexer.lex(markdown), FINDINGS_HEADING);

  return section === undefined ? undefined : nonBlankLines(section).slice(0, max);
}

function stderrLines(commandLog: readonly string[]): string[] {
  return commandLog.flatMap(raw => commandLogStderr(raw)?.split('\n') ?? []).filter(line => line.trim().length > 0);
}

/** The stage files that have findings, in order. */
function stageFindings(stageMarkdown: readonly ArtifactSource[]): FileFindings[] {
  return stageMarkdown
    .map(({ source, text }) => ({ file: source, lines: findingsLines(text, FINDINGS_LINES) ?? [] }))
    .filter(({ lines }) => lines.length > 0);
}

/**
 * Evidence priority: findings, then the files of a rebase conflict reported on stderr, then the last STDERR_LINES stderr
 * lines, without a BLOCKED: line, which is the reason itself.
 */
export function failureEvidence(sources: Pick<AttentionSources, 'commandLog' | 'stageMarkdown'>): FailureEvidence {
  const files = stageFindings(sources.stageMarkdown);
  if (files.length > 0) {
    return { kind: 'findings', files };
  }

  const stderr = stderrLines(sources.commandLog);
  const conflict = parseRebaseConflict(stderr);
  if (conflict !== undefined) {
    return { kind: 'conflicts', files: conflict.files };
  }

  const unexplained = stderr.filter(line => !line.startsWith(BLOCKED_PREFIX));

  return unexplained.length === 0 ? { kind: 'none' } : { kind: 'stderr', lines: unexplained.slice(-STDERR_LINES) };
}

function gateAttention(sources: AttentionSources): Attention {
  const { task } = sources.view;
  const read = readGateQuestions(sources.gateJson, task.stage);
  if (read.kind === 'ok') {
    const note = hasFacGateNote(task) ? { note: task.note } : {};

    return { kind: 'gate', stage: task.stage, gate: read.gate, ...note };
  }

  return { kind: 'gate-unread', stage: task.stage, problem: describeGateProblem(read), note: task.note };
}

/** Why the task needs the person or waits for other tasks, built only from what fac already wrote to disk. */
export function buildAttention(sources: AttentionSources): Attention {
  const { view } = sources;
  const { task } = view;
  if (view.stale) {
    return { kind: 'stale' };
  }
  if (view.waitsForSlot) {
    return { kind: 'slot' };
  }
  if (task.status === 'awaiting_gate') {
    return gateAttention(sources);
  }
  const awaited = awaitedOf(view);
  if (awaited?.kind === 'dependencies') {
    return { kind: 'dependencies', waitsFor: awaited.ids, ended: awaited.ended };
  }
  if (awaited?.kind === 'hold') {
    return { kind: 'held', hold: awaited.hold, stage: task.stage };
  }
  if (!isStopped(task.status)) {
    return { kind: 'none' };
  }

  return {
    kind: 'stopped',
    status: task.status,
    stage: task.stage,
    loops: task.loops[task.stage] ?? 0,
    reason: task.note ?? `${task.stage} ${task.status}`,
    evidence: failureEvidence(sources),
  };
}
