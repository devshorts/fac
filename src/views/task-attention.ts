import { Lexer, type Token } from 'marked';

import type { TaskView } from '../engine/engine-contracts.js';
import { commandLogStderr } from '../runners/log-format.js';
import { describeGateProblem, readGateQuestions, type GateQuestions } from '../tasks/gate-questions.js';
import { isStopped, type StoppedStatus } from '../tasks/task-state.js';
import type { ArtifactSource } from './task-artifacts.js';

export const FINDINGS_LINES = 5;
export const STDERR_LINES = 5;

const FINDINGS_HEADING = 'findings';
const REBASE_CONFLICT = 'rebase conflict:';

/** What the failing stage left behind that explains the failure. */
export type FailureEvidence =
  | { readonly kind: 'findings'; readonly file: string; readonly lines: readonly string[] }
  | { readonly kind: 'conflicts'; readonly files: readonly string[] }
  | { readonly kind: 'stderr'; readonly lines: readonly string[] }
  | { readonly kind: 'none' };

/** Why a task needs the person, if it does. */
export type Attention =
  /** ready, running, paused, done or cancelled. */
  | { readonly kind: 'none' }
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
  | { readonly kind: 'gate'; readonly stage: string; readonly gate: GateQuestions }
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

function isSectionEnd(token: Token): boolean {
  return token.type === 'heading' && token.depth <= 2;
}

function nonBlankLines(tokens: readonly Token[]): string[] {
  return tokens.flatMap((token) => token.raw.split('\n')).map((line) => line.trim()).filter((line) => line.length > 0);
}

/** First `max` non-blank lines under the first `## Findings` heading, up to the next heading of depth <= 2. */
export function findingsLines(markdown: string, max: number): string[] | undefined {
  const tokens = Lexer.lex(markdown);
  const start = tokens.findIndex((token) => token.type === 'heading' && token.depth === 2 && token.text.trim().toLowerCase() === FINDINGS_HEADING);
  if (start < 0) return undefined;

  const rest = tokens.slice(start + 1);
  const end = rest.findIndex(isSectionEnd);
  return nonBlankLines(end < 0 ? rest : rest.slice(0, end)).slice(0, max);
}

function stderrLines(commandLog: readonly string[]): string[] {
  return commandLog.flatMap((raw) => commandLogStderr(raw)?.split('\n') ?? []).filter((line) => line.trim().length > 0);
}

function conflictFiles(lines: readonly string[]): string[] | undefined {
  const marker = lines.findLastIndex((line) => line.startsWith(REBASE_CONFLICT));
  return marker < 0 ? undefined : lines.slice(marker + 1).map((line) => line.trim());
}

function stageFindings(stageMarkdown: readonly ArtifactSource[]): FailureEvidence | undefined {
  for (const { source, text } of stageMarkdown) {
    const lines = findingsLines(text, FINDINGS_LINES);
    if (lines !== undefined && lines.length > 0) return { kind: 'findings', file: source, lines };
  }
  return undefined;
}

/** Evidence priority: findings, then lines after a `rebase conflict:` stderr line, then the last STDERR_LINES stderr lines. */
export function failureEvidence(sources: Pick<AttentionSources, 'stageMarkdown' | 'commandLog'>): FailureEvidence {
  const findings = stageFindings(sources.stageMarkdown);
  if (findings !== undefined) return findings;

  const stderr = stderrLines(sources.commandLog);
  const conflicts = conflictFiles(stderr);
  if (conflicts !== undefined) return { kind: 'conflicts', files: conflicts };
  return stderr.length === 0 ? { kind: 'none' } : { kind: 'stderr', lines: stderr.slice(-STDERR_LINES) };
}

function gateAttention(sources: AttentionSources): Attention {
  const { task } = sources.view;
  const read = readGateQuestions(sources.gateJson, task.stage);
  if (read.kind === 'ok') return { kind: 'gate', stage: task.stage, gate: read.gate };
  return { kind: 'gate-unread', stage: task.stage, problem: describeGateProblem(read), note: task.note };
}

/** Why the task needs the person, built only from what fac already wrote to disk. */
export function buildAttention(sources: AttentionSources): Attention {
  const { view } = sources;
  const { task } = view;
  if (view.stale) return { kind: 'stale' };
  if (task.status === 'awaiting_gate') return gateAttention(sources);
  if (!isStopped(task.status)) return { kind: 'none' };
  return {
    kind: 'stopped',
    status: task.status,
    stage: task.stage,
    loops: task.loops[task.stage] ?? 0,
    reason: task.note ?? `${task.stage} ${task.status}`,
    evidence: failureEvidence(sources),
  };
}
