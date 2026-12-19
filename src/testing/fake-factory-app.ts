import { vi } from 'vitest';

import type {
  CancelInput,
  CancelPreview,
  CancelReport,
  DeleteReport,
  FactoryAppApi,
  NewTaskInput,
  NewTaskResult,
  PauseInput,
  QueuedTaskView,
  RenameReport,
  TaskView,
} from '../engine/engine-contracts.js';
import type { BriefChatView, EndedDependencies } from '../engine/tasks/view/task-view.js';
import type { ResumeTarget } from '../engine/workflow/resume-target.js';
import type { ChangeSet } from '../git/change-set.js';
import type { WorktreeChanges } from '../git/git-service.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { StageHold } from '../queue/stage-holds.js';
import type { AgentRunner, ChatLogParser, ToolCallParser } from '../runners/runner.js';
import type {
  Brainstorm,
  Hold,
  InboxEvent,
  RunRecord,
  StageFailure,
  TaskKind,
  TaskSizing,
  TaskState,
  TaskStatus,
  TicketRef,
} from '../tasks/task-state.js';

import { type FactoryConfig, PersonaSchema, type RunnerKind, type Workflow, WorkflowSchema } from '../config/schema.js';
import { hearsStageMessages } from '../engine/driver/stage/stage-session.js';
import { FactoryError } from '../engine/errors.js';
import { taskNeedsYou } from '../engine/tasks/view/task-links.js';
import { orderQueue, planMove, queueEntries, type QueueMove, withRanks } from '../queue/task-queue.js';
import { AgyChatParser, ClaudeChatParser } from '../runners/chat-parsers.js';
import { formatAgyLogLine, formatClaudeLogLine, formatCommandLogLine } from '../runners/log-format.js';
import { AgyToolCalls, ClaudeToolCalls } from '../runners/tool-call-parsers.js';
import { buildDecisionLog, type DecisionEntry, newestFirst } from '../tasks/decision-log.js';
import { SPLIT_EXAMPLE } from '../tasks/split-proposal.js';
import { deriveTaskTitle } from '../tasks/task-title.js';
import { sampleChangeSet } from './changed-file-fixtures.js';
import { FakeRunner } from './fake-runner.js';
import { UnsuppliedFactoryApp } from './unsupplied-factory-app.js';

export interface TaskViewOptions {
  status: TaskStatus;
  kind?: TaskKind;
  stage?: string;
  stale?: boolean;
  /** Defaults to false. */
  waitsForSlot?: boolean;
  runs?: RunRecord[];
  size?: TaskSizing;
  scopes?: string[];
  note?: string;
  gateHeldByFac?: true;
  beforeGateFailed?: true;
  artifactUrl?: string;
  /** Defaults to false. */
  boardsUnpublished?: boolean;
  gateQuestionCount?: number;
  queueRank?: string;
  dependsOn?: string[];
  /** Defaults to []. */
  waitsFor?: string[];
  /** Each list defaults to []. */
  ended?: Partial<EndedDependencies>;
  stageHold?: StageHold;
  pathHold?: { files: string[]; contents?: Record<string, string> };
  heldSince?: string;
  parent?: string;
  ticket?: TicketRef;
  hold?: Hold;
  brainstorm?: Brainstorm;
  loops?: TaskState['loops'];
  lastFailure?: StageFailure;
  /** Defaults to its createdAt. */
  updatedAt?: string;
  /** Defaults to status running and not stale. */
  driverAlive?: boolean;
  /** Defaults to its createdAt while the driver is alive. */
  driverStartedAt?: string;
  briefChat?: BriefChatView;
}

const CREATED_AT = '2026-01-01T00:00:00.000Z';

/** A TaskView with defaults; needsYou follows the engine's rule. */
export function taskView(id: string, options: TaskViewOptions): TaskView {
  const stale = options.stale ?? false;
  const waitsForSlot = options.waitsForSlot ?? false;
  const stage = options.stage ?? 'plan';
  const runs = options.runs ?? [];
  const ended = { cancelled: [], split: [], ...options.ended };
  const driverAlive = options.driverAlive ?? (options.status === 'running' && !stale && !waitsForSlot);

  return {
    task: {
      id,
      title: `Task ${id}`,
      kind: options.kind ?? 'change',
      branch: `factory/${id}`,
      worktree: `.factory/worktrees/${id}`,
      baseRef: 'abc123',
      stage,
      status: options.status,
      setupDone: true,
      loops: options.loops ?? {},
      conflictLoops: {},
      cycles: 0,
      inboxCursor: 0,
      runs,
      ...(options.size === undefined ? {} : { size: options.size }),
      ...(options.pathHold === undefined ? {} : { pathHold: options.pathHold }),
      ...(options.scopes === undefined ? {} : { scopes: options.scopes }),
      ...(options.queueRank === undefined ? {} : { queueRank: options.queueRank }),
      dependsOn: options.dependsOn ?? [],
      ...(options.parent === undefined ? {} : { parent: options.parent }),
      ...(options.ticket === undefined ? {} : { ticket: options.ticket }),
      ...(options.hold === undefined ? {} : { hold: options.hold }),
      ...(options.brainstorm === undefined ? {} : { brainstorm: options.brainstorm }),
      createdAt: CREATED_AT,
      updatedAt: options.updatedAt ?? CREATED_AT,
      ...(options.note === undefined ? {} : { note: options.note }),
      ...(options.heldSince === undefined ? {} : { heldSince: options.heldSince }),
      ...(options.gateHeldByFac === undefined ? {} : { gateHeldByFac: options.gateHeldByFac }),
      ...(options.beforeGateFailed === undefined ? {} : { beforeGateFailed: options.beforeGateFailed }),
      ...(options.lastFailure === undefined ? {} : { lastFailure: options.lastFailure }),
    },
    driverAlive,
    canTalk: hearsStageMessages({ stage, runs, status: options.status }, driverAlive),
    ...(driverAlive ? { driverStartedAt: options.driverStartedAt ?? CREATED_AT } : {}),
    stale,
    waitsForSlot,
    lastRun: runs.at(-1),
    needsYou: taskNeedsYou({ status: options.status, stale, waitsForSlot, ended }),
    gate: 'if-needed',
    ...(options.artifactUrl === undefined ? {} : { artifactUrl: options.artifactUrl }),
    boardsUnpublished: options.boardsUnpublished ?? false,
    children: [],
    waitsFor: options.waitsFor ?? [],
    ended,
    ...(options.stageHold === undefined ? {} : { stageHold: options.stageHold }),
    ...(options.gateQuestionCount === undefined ? {} : { gateQuestionCount: options.gateQuestionCount }),
    ...(options.briefChat === undefined ? {} : { briefChat: options.briefChat }),
  };
}

/** A run that wrote a log; every kind but skipped. */
export type LoggedRunRecord = RunRecord & { logPath: string };

/** An agent run of the fake runner whose log is runs/<runId>.jsonl. */
export function agentRun(
  runId: string,
  options: { stage: string; persona: string; startedAt: string }
): LoggedRunRecord {
  return {
    runId,
    stage: options.stage,
    kind: 'persona',
    persona: options.persona,
    runner: 'claude',
    startedAt: options.startedAt,
    logPath: `runs/${runId}.jsonl`,
  };
}

/** A command run (no runner) whose log is runs/<runId>.jsonl. */
export function commandRun(
  runId: string,
  options: { stage: string; startedAt: string; exitCode?: number }
): LoggedRunRecord {
  return {
    runId,
    stage: options.stage,
    kind: 'command',
    startedAt: options.startedAt,
    ...(options.exitCode === undefined ? {} : { exitCode: options.exitCode }),
    logPath: `runs/${runId}.jsonl`,
  };
}

/** The time FakeFactoryApp.say stamps on the message it appends to the inbox. */
export const FAKE_SAY_AT = '2026-01-01T12:00:00.000Z';

/** Workflow plan/synthesize/design with personas planner(writes plan.md), synthesizer(writes plan.md, questions.md), designer(writes design.md). */
export function tuiTestConfig(tui: Partial<Workflow['tui']> = {}): FactoryConfig {
  const personas = [
    { name: 'planner', description: 'Plans', prompt: 'You plan.', writes: ['plan.md'] },
    { name: 'synthesizer', description: 'Asks', prompt: 'You ask.', writes: ['plan.md', 'questions.md'] },
    { name: 'designer', description: 'Designs', prompt: 'You design.', writes: ['design.md'] },
  ].map(input => PersonaSchema.parse(input));

  return {
    workflow: WorkflowSchema.parse({
      stages: [
        { name: 'plan', description: 'Plan it', persona: 'planner' },
        { name: 'synthesize', description: 'Ask', persona: 'synthesizer', gate: 'if-needed' },
        { name: 'design', description: 'Design it', persona: 'designer', gate: 'if-needed' },
      ],
      tui,
    }),
    personas: new Map(personas.map(persona => [persona.name, persona])),
    contextDocs: [],
    localNotes: new Map(),
  };
}

/**
 * Workflow plan (planner writes plan.md, human gate), structure (critic writes structure.md, loops back to plan),
 * then the command stage pr.
 */
export function pipelineTestConfig(): FactoryConfig {
  const personas = [
    { name: 'planner', description: 'Plans', prompt: 'You plan.', writes: ['plan.md'] },
    { name: 'critic', description: 'Reviews structure', prompt: 'You review.', writes: ['structure.md'] },
  ].map(input => PersonaSchema.parse(input));

  return {
    workflow: WorkflowSchema.parse({
      stages: [
        { name: 'plan', description: 'Plan it', persona: 'planner', gate: 'human' },
        { name: 'structure', description: 'Review structure', persona: 'critic', onFail: 'plan', maxLoops: 2 },
        { name: 'pr', description: 'Open the PR', run: 'gh pr create', onFail: 'plan' },
      ],
    }),
    personas: new Map(personas.map(persona => [persona.name, persona])),
    contextDocs: [],
    localNotes: new Map(),
  };
}

export const EMPTY_CHANGE_SET: ChangeSet = sampleChangeSet([]);

type RunLogFormat = Pick<AgentRunner, 'chatParser' | 'formatLogLine' | 'toolCallParser'>;

const CLAUDE_LOG_FORMAT: RunLogFormat = {
  chatParser: () => new ClaudeChatParser(),
  formatLogLine: formatClaudeLogLine,
  toolCallParser: () => new ClaudeToolCalls(),
};

const RUNNER_LOG_FORMATS: Record<RunnerKind, RunLogFormat> = {
  claude: CLAUDE_LOG_FORMAT,
  ollama: CLAUDE_LOG_FORMAT,
  agy: {
    chatParser: () => new AgyChatParser(),
    formatLogLine: formatAgyLogLine,
    toolCallParser: () => new AgyToolCalls(),
  },
};

/** FactoryAppApi fake: vi.fn for mutating calls, fixed views, real FactoryPaths over a temp repo root. */
export class FakeFactoryApp extends UnsuppliedFactoryApp {
  override readonly addDependency = vi.fn<(taskId: string, dependencyId: string) => string[]>(() => []);
  override readonly answer = vi.fn<FactoryAppApi['answer']>(() => ({ outcome: 'started', settles: true }));
  override readonly approve = vi.fn<FactoryAppApi['approve']>(() => 'started');
  /** Defaults to a base branch that passes its checks. */
  override readonly baseBranchFailure = vi.fn<FactoryAppApi['baseBranchFailure']>(() => Promise.resolve(undefined));
  override readonly cancel = vi.fn<(taskId: string, input: CancelInput) => Promise<CancelReport>>(taskId =>
    Promise.resolve({ taskId, steps: [], failed: false })
  );
  override readonly changeSet = vi.fn<FactoryAppApi['changeSet']>(() => Promise.resolve(EMPTY_CHANGE_SET));
  override readonly clean = vi.fn<(taskId: string, options: { force: boolean }) => void>();
  override readonly deleteTask = vi.fn<(taskId: string) => DeleteReport>(() => ({ keptBranch: undefined }));
  override readonly ensureDriver = vi.fn<(taskId: string) => void>();
  override readonly forceRun = vi.fn<FactoryAppApi['forceRun']>();
  /** Inbox events per task id. */
  readonly inbox = new Map<string, InboxEvent[]>();
  override readonly listTasks = vi.fn<() => TaskView[]>(() => this.views);
  /** Applies planMove to the views, so the next listTasks() shows the new order. */
  override readonly moveQueued = vi.fn<(taskId: string, move: QueueMove) => string[]>((taskId, move) => {
    const tasks = this.views.map(view => view.task);
    const ranked = withRanks(tasks, planMove(orderQueue(tasks), taskId, move));
    this.views = this.views.map((view, index) => ({ ...view, task: ranked[index] ?? view.task }));

    return [];
  });
  /** Appends a ready task titled input.title, else the title derived from the brief, with the next T-NNN id; never starts it. */
  override readonly newTask = vi.fn<(input: NewTaskInput) => NewTaskResult>(input => {
    const id = `T-${String(this.views.length + 1).padStart(3, '0')}`;

    const view = taskView(id, {
      status: 'ready',
      ...(input.size === undefined ? {} : { size: { value: input.size, source: 'given' as const } }),
      ...(input.hold === undefined ? {} : { hold: input.hold }),
      ...(input.brainstorm === undefined ? {} : { brainstorm: { untilStop: input.brainstorm } }),
    });

    const title = input.title ?? deriveTaskTitle(input.brief, 'fac new Fix login timeout');
    const created = { ...view, task: { ...view.task, title } };
    this.views = [...this.views, created];

    return { task: created.task, started: false };
  });
  override readonly pause = vi.fn<(taskId: string, input: PauseInput) => void>();
  /** Defaults to a worktree and a branch and no PR. */
  override readonly previewCancel = vi.fn<(taskId: string) => Promise<CancelPreview>>(taskId =>
    Promise.resolve({ taskId, worktree: true, branch: true })
  );
  /** Proposes SPLIT_EXAMPLE for any task. */
  override readonly proposedSplit = vi.fn<FactoryAppApi['proposedSplit']>(() => SPLIT_EXAMPLE);
  override readonly pruneDoneTasks = vi.fn<() => string[]>(() => []);
  override readonly recordArtifact = vi.fn<(taskId: string, url: string) => string | undefined>();
  override readonly removeDependency = vi.fn<(taskId: string, dependencyId: string) => string[]>(() => []);
  /** Reports success and changes no view. */
  override readonly rename = vi.fn<(taskId: string, title: string) => Promise<RenameReport>>((taskId, title) =>
    Promise.resolve({ taskId, title })
  );
  override readonly reply = vi.fn<FactoryAppApi['reply']>(() => 'started');
  override readonly resume = vi.fn<FactoryAppApi['resume']>(() => 'started');
  /** Defaults to no agent session. */
  override readonly resumeTarget = vi.fn<(taskId: string) => ResumeTarget | undefined>(() => undefined);
  /** Reports that the current stage's agent hears the message. */
  override readonly say = vi.fn<FactoryAppApi['say']>((taskId, text) => {
    this.inbox.set(taskId, [...this.inboxEvents(taskId), { type: 'message', text, at: FAKE_SAY_AT }]);

    return 'stage';
  });
  override readonly setBrainstorm = vi.fn<FactoryAppApi['setBrainstorm']>();
  override readonly setHold = vi.fn<(taskId: string, hold: Hold | undefined) => string[]>(() => []);
  /** Reports two new tasks, T-002 and T-003, and changes no view. */
  override readonly split = vi.fn<FactoryAppApi['split']>(taskId => ({
    taskId,
    created: [
      { key: 'store', taskId: 'T-002', title: 'Add store', dependsOn: [] },
      { key: 'page', taskId: 'T-003', title: 'Add page', dependsOn: ['T-002'] },
    ],
    started: [],
    unfinished: [],
  }));
  override readonly startQueued = vi.fn<() => string[]>(() => []);
  /** Reports every task as released at once. */
  override readonly startWhenReleased = vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve());
  override readonly stop = vi.fn<(taskId: string) => void>();
  /** Defaults to no worktree. */
  override readonly worktreeChanges = vi.fn<(taskId: string) => Promise<WorktreeChanges | undefined>>(() =>
    Promise.resolve(undefined)
  );
  override readonly worktreeHead = vi.fn<FactoryAppApi['worktreeHead']>(() => undefined);
  private runnerLogs = false;

  constructor(
    paths: FactoryPaths,
    private views: TaskView[],
    config: FactoryConfig = tuiTestConfig()
  ) {
    super(paths, config);
  }

  override allDecisions(): DecisionEntry[] {
    return newestFirst(this.views.map(view => this.decisionLog(view.task.id)));
  }

  override chatParser(run: RunRecord): ChatLogParser | undefined {
    return this.logFormatOf(run)?.chatParser();
  }

  override decisionLog(taskId: string): DecisionEntry[] {
    return buildDecisionLog(taskId, this.inboxEvents(this.getTask(taskId).task.id));
  }

  override formatLogLine(run: RunRecord, raw: string): string | undefined {
    const format = this.logFormatOf(run);

    return format === undefined ? formatCommandLogLine(raw) : format.formatLogLine(raw);
  }

  override getTask(taskId: string): TaskView {
    const view = this.views.find(candidate => candidate.task.id === taskId);
    if (view === undefined) {
      throw new FactoryError(`No task ${taskId}.`);
    }

    return view;
  }

  override inboxEvents(taskId: string): InboxEvent[] {
    return this.inbox.get(taskId) ?? [];
  }

  /** Reads agent run logs as each run's real runner writes them, in place of the fake runner's {"text": ...} lines. */
  parseLogsLikeRunners(): this {
    this.runnerLogs = true;

    return this;
  }

  override queue(): QueuedTaskView[] {
    const entries = queueEntries(this.views.map(view => view.task));

    return entries.map(({ task, ...entry }) => ({ ...entry, view: this.getTask(task.id) }));
  }

  /** Swaps in a view for the task with the same id; the next listTasks() shows it. */
  replaceView(next: TaskView): void {
    this.views = this.views.map(view => (view.task.id === next.task.id ? next : view));
  }

  override toolCallParser(run: RunRecord): ToolCallParser | undefined {
    return this.logFormatOf(run)?.toolCallParser();
  }

  private logFormatOf(run: RunRecord): RunLogFormat | undefined {
    if (run.runner === undefined) {
      return undefined;
    }

    return this.runnerLogs ? RUNNER_LOG_FORMATS[run.runner] : new FakeRunner();
  }
}
