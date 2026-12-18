import path from 'node:path';

import type { FactoryPaths } from '../paths/factory-paths.js';
import type { RunRecord } from '../tasks/task-state.js';
import type { RunChatCache } from '../views/run-chat-cache.js';
import type { CommandFailure, RunLogEvidence } from '../views/run-explanations.js';

import { parseRebaseConflict } from '../engine/driver/branches/rebase-conflict.js';
import { feedbackOfPrompt } from '../engine/prompts/prompt-feedback.js';
import { parseBlockedReason } from '../engine/signals/blocked-report.js';
import { RunLogReader } from '../logs/run-log-reader.js';
import { commandLogText, loggedUserText, shortText } from '../runners/log-format.js';

/** A runner logs its first message at the start, after at most a few lines about the session. */
const PROMPT_WITHIN_LINES = 5;

function failureIn(lines: readonly string[]): CommandFailure {
  const conflict = parseRebaseConflict(lines);
  const blocked = parseBlockedReason(lines);
  const lastLine = lines.findLast(line => line.trim() !== '');

  return {
    ...(conflict === undefined ? {} : { conflictFiles: conflict.files }),
    ...(blocked === undefined ? {} : { blocked }),
    ...(lastLine === undefined ? {} : { lastLine: shortText(lastLine) }),
  };
}

/** Reads why runs failed and what they were asked from their logs, each log once: a failed command writes no more. */
export class RunLogEvidenceCache {
  private readonly failures = new Map<string, CommandFailure>();
  private readonly feedback = new Map<string, string | undefined>();

  constructor(
    private readonly paths: Pick<FactoryPaths, 'taskDir'>,
    private readonly chats: RunChatCache
  ) {}

  forTask(taskId: string): RunLogEvidence {
    return {
      commandFailure: run => this.commandFailure(taskId, run),
      feedback: run => this.feedbackOf(taskId, run),
      blockedReason: run => this.blockedReason(taskId, run),
    };
  }

  private blockedReason(taskId: string, run: RunRecord): string | undefined {
    const items = this.chats.read(taskId, [run]).flatMap(chat => chat.items);
    const last = items.findLast(({ kind }) => kind === 'text');

    return last === undefined ? undefined : parseBlockedReason(last.text.split('\n'));
  }

  private commandFailure(taskId: string, run: RunRecord): CommandFailure {
    const file = this.fileOf(taskId, run);
    if (file === undefined) {
      return {};
    }
    const cached = this.failures.get(file);
    if (cached !== undefined) {
      return cached;
    }
    const failure = failureIn(new RunLogReader(file).readFrom(0).lines.flatMap(raw => commandLogText(raw) ?? []));
    this.failures.set(file, failure);

    return failure;
  }

  private feedbackOf(taskId: string, run: RunRecord): string | undefined {
    const file = run.kind === 'persona' ? this.fileOf(taskId, run) : undefined;
    if (file === undefined) {
      return undefined;
    }
    if (this.feedback.has(file)) {
      return this.feedback.get(file);
    }

    const prompt = new RunLogReader(file)
      .head(PROMPT_WITHIN_LINES)
      .map(loggedUserText)
      .find(text => text !== undefined);

    if (prompt === undefined) {
      return undefined;
    }
    const feedback = feedbackOfPrompt(prompt);
    this.feedback.set(file, feedback);

    return feedback;
  }

  private fileOf(taskId: string, { logPath }: RunRecord): string | undefined {
    return logPath === undefined ? undefined : path.join(this.paths.taskDir(taskId), logPath);
  }
}
