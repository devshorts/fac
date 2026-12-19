import type { ClaudeFullMode, PermissionLevel, RunnerKind } from '../config/schema.js';
import type { RunTokens } from '../tasks/task-state.js';

/** What the driver wants the live run to do, checked every poll. */
export type RunControl = 'continue' | 'pause' | 'stop';

/** session-missing: the CLI no longer has the session. not-started: the resume ended before the session showed up. */
export type ResumeFailure = 'not-started' | 'session-missing';

/** Bridge from the task inbox to a live run. Implemented by the driver. */
export interface RunChannel {
  /** Drains user messages that arrived since the last call. */
  takeMessages(): string[];
  /** pause: finish after the current turn. stop: kill the process group now. */
  control(): RunControl;
}

export interface RunRequest {
  cwd: string;
  /** Short persona instructions. claude: --append-system-prompt. agy: prepended to firstMessage. */
  systemPrompt: string;
  /** Task context and the stage instruction. */
  firstMessage: string;
  model?: string;
  /** claude: --effort <level>. agy ignores it. */
  effort?: string;
  /**
   * US dollars this run may spend, earlier runs of its session excluded; absent = no limit. claude: --max-budget-usd.
   * agy and ollama ignore it.
   */
  maxCostUsd?: number;
  permissions: PermissionLevel;
  claudeFullMode: ClaudeFullMode;
  /** claude: false starts the session without skills, MCP servers and subagents. agy ignores it. */
  claudeExtensions: boolean;
  allowedTools: string[];
  /** Extra directories the agent may access (the task folder, since cwd is the worktree). */
  addDirs: string[];
  /**
   * The workflow's vars.check, trimmed; undefined when unset or blank (see config/stages/check-command.ts checkCommandOf).
   * claude adds exact-match Bash rules for it to task-files runs; agy ignores it.
   */
  checkCommand: string | undefined;
  /** Continue an existing session instead of starting a new one. */
  resumeSessionId?: string;
  /** Display name for the session (claude --name); the same for every run of a stage. */
  sessionName: string;
  /** Absolute path; every raw stdout line of the runner is appended here. */
  logPath: string;
  channel: RunChannel;
  /** Called once the session id is known so the driver can persist it before the run ends. */
  onSessionId(sessionId: string): void;
  pollMs?: number;
}

export interface RunOutcome {
  /** Provider usage window reset, in Unix milliseconds. */
  retryAtMs?: number;
  /** undefined when the run ended before the CLI reported a session (e.g. agy exited before its init event). */
  sessionId: string | undefined;
  exitCode: number;
  /** Final assistant text of each completed turn, in order. */
  turnTexts: string[];
  /** True when the run ended because control() returned 'stop'. */
  stopped: boolean;
  /** Tokens summed over every result of the run; undefined when the CLI reported none. */
  tokens: RunTokens | undefined;
  /**
   * The CLI's cumulative cost for the session, in USD, as of its last result in this run (claude total_cost_usd;
   * it includes earlier runs of a resumed session). undefined when not reported.
   */
  sessionCostUsd: number | undefined;
  /**
   * Set when resumeSessionId was given and that session never started: firstMessage was not delivered, no channel
   * message was taken, turnTexts is empty and exitCode is not 0. Absent otherwise.
   */
  resumeFailure?: ResumeFailure;
  /** The CLI ended the run because it reached maxCostUsd; absent otherwise. */
  budgetReached?: true;
  /** A fac-authored remark about how the run ended, e.g. that fac ended the process; absent when there is none. */
  note?: string;
}

/** One piece of what an agent said during a run: reply text, or a one-line summary of a tool call. */
export interface AgentChatItem {
  readonly kind: 'text' | 'tool';
  readonly text: string;
  /** tool only: ms from start to result; absent while running or when either line has no stamp. */
  readonly durationMs?: number;
}

/** One tool call found in a run log. */
export interface ToolCallTiming {
  /** 0-based index, among all lines given to add() (before any filtering), of the line that started the call. */
  readonly line: number;
  /** Same text as the call's chat item, e.g. "Bash pnpm test". */
  readonly summary: string;
  /** ms; undefined while running or when either line has no stamp. */
  readonly durationMs: number | undefined;
}

/** What one raw line fed to a ToolCallParser started. */
export interface ToolCallLine {
  /** Indexes into calls() of the calls this line starts, in log order; empty when it starts none. */
  readonly started: readonly number[];
}

/** Pairs tool starts with their results over one run's raw log lines, fed in order. */
export interface ToolCallParser {
  add(raw: string): ToolCallLine;
  calls(): ToolCallTiming[];
}

/** Turns one run's raw log lines, fed in order, into chat items. Stateful: agy streams one reply over many lines. */
export interface ChatLogParser {
  add(raw: string): void;
  items(): AgentChatItem[];
}

export interface AgentRunner {
  readonly kind: RunnerKind;
  run(request: RunRequest): Promise<RunOutcome>;
  /**
   * argv to resume the session interactively in a terminal, e.g. ['claude', '--resume', id, '--name', name]. model is the
   * one the session ran on; ollama requires it.
   */
  interactiveArgv(sessionId: string, sessionName: string, model?: string): string[];
  /** One human-readable line for a raw log line, or undefined to hide it. */
  formatLogLine(raw: string): string | undefined;
  /** A fresh parser for the raw log of one run of this runner. */
  chatParser(): ChatLogParser;
  /** A fresh tool-call parser for the raw log of one run of this runner. */
  toolCallParser(): ToolCallParser;
}
