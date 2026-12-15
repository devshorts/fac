import { vi } from 'vitest';

import { PersonaSchema, WorkflowSchema, type FactoryConfig } from '../config/schema.js';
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
  ResumeOptions,
  TaskView,
} from '../engine/engine-contracts.js';
import { FactoryError } from '../engine/errors.js';
import type { ResumeTarget } from '../engine/resume-target.js';
import type { WorktreeChanges } from '../git/git-service.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import { orderQueue, planMove, queueEntries, withRanks, type QueueMove } from '../queue/task-queue.js';
import { formatCommandLogLine } from '../runners/log-format.js';
import type { ChatLogParser } from '../runners/runner.js';
import { buildDecisionLog, newestFirst, type DecisionEntry } from '../tasks/decision-log.js';
import type { GateSource, Hold, InboxEvent, RunRecord, TaskKind, TaskSizing, TaskStatus } from '../tasks/task-state.js';
import type { ChangeSet } from '../views/changed-files.js';
import { FakeRunner } from './fake-runner.js';

const NEEDS_YOU: ReadonlySet<TaskStatus> = new Set(['awaiting_gate', 'blocked', 'failed']);

export interface TaskViewOptions {
  status: TaskStatus;
  kind?: TaskKind;
  stage?: string;
  stale?: boolean;
  runs?: RunRecord[];
  size?: TaskSizing;
  note?: string;
  artifactUrl?: string;
  /** Defaults to false. */
  boardsUnpublished?: boolean;
  queueRank?: string;
  dependsOn?: string[];
  hold?: Hold;
}

/** A TaskView with defaults; needsYou = stale || status in {awaiting_gate, blocked, failed}, like the engine. */
export function taskView(id: string, options: TaskViewOptions): TaskView {
  const stale = options.stale ?? false;
  const runs = options.runs ?? [];
  return {
    task: {
      id,
      title: `Task ${id}`,
      kind: options.kind ?? 'change',
      branch: `factory/${id}`,
      worktree: `.factory/worktrees/${id}`,
      baseRef: 'abc123',
      stage: options.stage ?? 'plan',
      status: options.status,
      setupDone: true,
      loops: {},
      conflictLoops: {},
      inboxCursor: 0,
      runs,
      ...(options.size === undefined ? {} : { size: options.size }),
      ...(options.queueRank === undefined ? {} : { queueRank: options.queueRank }),
      dependsOn: options.dependsOn ?? [],
      ...(options.hold === undefined ? {} : { hold: options.hold }),
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      ...(options.note === undefined ? {} : { note: options.note }),
    },
    driverAlive: options.status === 'running' && !stale,
    stale,
    lastRun: runs.at(-1),
    needsYou: stale || NEEDS_YOU.has(options.status),
    gate: 'if-needed',
    ...(options.artifactUrl === undefined ? {} : { artifactUrl: options.artifactUrl }),
    boardsUnpublished: options.boardsUnpublished ?? false,
  };
}

/** A run that wrote a log; every kind but skipped. */
export type LoggedRunRecord = RunRecord & { logPath: string };

/** An agent run of the fake runner whose log is runs/<runId>.jsonl. */
export function agentRun(runId: string, options: { stage: string; persona: string; startedAt: string }): LoggedRunRecord {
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
export function commandRun(runId: string, options: { stage: string; startedAt: string; exitCode?: number }): LoggedRunRecord {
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
export function tuiTestConfig(): FactoryConfig {
  const personas = [
    { name: 'planner', description: 'Plans', prompt: 'You plan.', writes: ['plan.md'] },
    { name: 'synthesizer', description: 'Asks', prompt: 'You ask.', writes: ['plan.md', 'questions.md'] },
    { name: 'designer', description: 'Designs', prompt: 'You design.', writes: ['design.md'] },
  ].map((input) => PersonaSchema.parse(input));
  return {
    workflow: WorkflowSchema.parse({
      stages: [
        { name: 'plan', description: 'Plan it', persona: 'planner' },
        { name: 'synthesize', description: 'Ask', persona: 'synthesizer', gate: 'if-needed' },
        { name: 'design', description: 'Design it', persona: 'designer', gate: 'if-needed' },
      ],
    }),
    personas: new Map(personas.map((persona) => [persona.name, persona])),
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
  ].map((input) => PersonaSchema.parse(input));
  return {
    workflow: WorkflowSchema.parse({
      stages: [
        { name: 'plan', description: 'Plan it', persona: 'planner', gate: 'human' },
        { name: 'structure', description: 'Review structure', persona: 'critic', onFail: 'plan', maxLoops: 2 },
        { name: 'pr', description: 'Open the PR', run: 'gh pr create', onFail: 'plan' },
      ],
    }),
    personas: new Map(personas.map((persona) => [persona.name, persona])),
    contextDocs: [],
    localNotes: new Map(),
  };
}

export const EMPTY_CHANGE_SET: ChangeSet = {
  source: { kind: 'worktree', base: 'origin/main' },
  files: [],
  totals: { files: 0, insertions: 0, deletions: 0 },
  uncommittedFiles: 0,
};

/** FactoryAppApi fake: vi.fn for mutating calls, fixed views, real FactoryPaths over a temp repo root. */
export class FakeFactoryApp implements FactoryAppApi {
  readonly approve = vi.fn<(taskId: string, source: GateSource) => void>();
  readonly reply = vi.fn<(taskId: string, text: string, source: GateSource) => void>();
  readonly say = vi.fn<(taskId: string, text: string) => void>((taskId, text) => {
    this.inbox.set(taskId, [...this.inboxEvents(taskId), { type: 'message', text, at: FAKE_SAY_AT }]);
  });
  readonly pause = vi.fn<(taskId: string, input: PauseInput) => void>();
  readonly stop = vi.fn<(taskId: string) => void>();
  readonly resume = vi.fn<(taskId: string, options?: ResumeOptions) => void>();
  readonly clean = vi.fn<(taskId: string, options: { force: boolean }) => void>();
  readonly cancel = vi.fn<(taskId: string, input: CancelInput) => Promise<CancelReport>>(async (taskId) => ({
    taskId,
    steps: [],
    failed: false,
  }));
  /** Defaults to a worktree and a branch and no PR. */
  readonly previewCancel = vi.fn<(taskId: string) => Promise<CancelPreview>>(async (taskId) => ({
    taskId,
    worktree: true,
    branch: true,
  }));
  readonly deleteTask = vi.fn<(taskId: string) => DeleteReport>(() => ({ keptBranch: undefined }));
  readonly ensureDriver = vi.fn<(taskId: string) => void>();
  readonly recordArtifact = vi.fn<(taskId: string, url: string) => string | undefined>();
  readonly addDependency = vi.fn<(taskId: string, dependencyId: string) => string[]>(() => []);
  readonly setHold = vi.fn<(taskId: string, hold: Hold | undefined) => string[]>(() => []);
  readonly startQueued = vi.fn<() => string[]>(() => []);
  /** Applies planMove to the views, so the next listTasks() shows the new order. */
  readonly moveQueued = vi.fn<(taskId: string, move: QueueMove) => string[]>((taskId, move) => {
    const tasks = this.views.map((view) => view.task);
    const ranked = withRanks(tasks, planMove(orderQueue(tasks), taskId, move));
    this.views = this.views.map((view, index) => ({ ...view, task: ranked[index] ?? view.task }));
    return [];
  });
  /** Defaults to no worktree. */
  readonly worktreeChanges = vi.fn<(taskId: string) => Promise<WorktreeChanges | undefined>>(async () => undefined);
  readonly changeSet = vi.fn<FactoryAppApi['changeSet']>(() => EMPTY_CHANGE_SET);
  readonly worktreeHead = vi.fn<FactoryAppApi['worktreeHead']>(() => undefined);
  /** Appends a ready task titled input.title with the next T-NNN id; never starts it. */
  readonly newTask = vi.fn<(input: NewTaskInput) => NewTaskResult>((input) => {
    const id = `T-${String(this.views.length + 1).padStart(3, '0')}`;
    const view = taskView(id, {
      status: 'ready',
      ...(input.size === undefined ? {} : { size: { value: input.size, source: 'given' as const } }),
      ...(input.hold === undefined ? {} : { hold: input.hold }),
    });
    const created = { ...view, task: { ...view.task, title: input.title } };
    this.views = [...this.views, created];
    return { task: created.task, started: false };
  });
  readonly listTasks = vi.fn<() => TaskView[]>(() => this.views);
  /** Defaults to no agent session. */
  readonly resumeTarget = vi.fn<(taskId: string) => ResumeTarget | undefined>(() => undefined);
  /** Inbox events per task id. */
  readonly inbox = new Map<string, InboxEvent[]>();

  constructor(
    readonly paths: FactoryPaths,
    private views: TaskView[],
    readonly config: FactoryConfig = tuiTestConfig(),
  ) {}

  /** Swaps in a view for the task with the same id; the next listTasks() shows it. */
  replaceView(next: TaskView): void {
    this.views = this.views.map((view) => (view.task.id === next.task.id ? next : view));
  }

  getTask(taskId: string): TaskView {
    const view = this.views.find((candidate) => candidate.task.id === taskId);
    if (view === undefined) {
      throw new FactoryError(`No task ${taskId}.`);
    }
    return view;
  }

  queue(): QueuedTaskView[] {
    const entries = queueEntries(this.views.map((view) => view.task));
    return entries.map(({ task, ...entry }) => ({ ...entry, view: this.getTask(task.id) }));
  }

  startOnboarding(): never {
    throw new Error('not used');
  }

  prBody(): never {
    throw new Error('not used');
  }

  gateQuestions(): never {
    throw new Error('not used');
  }

  onboardingReview(): never {
    throw new Error('not used');
  }

  answer(): never {
    throw new Error('not used');
  }

  formatLogLine(run: RunRecord, raw: string): string | undefined {
    return run.runner === undefined ? formatCommandLogLine(raw) : new FakeRunner().formatLogLine(raw);
  }

  inboxEvents(taskId: string): InboxEvent[] {
    return this.inbox.get(taskId) ?? [];
  }

  decisionLog(taskId: string): DecisionEntry[] {
    return buildDecisionLog(taskId, this.inboxEvents(this.getTask(taskId).task.id));
  }

  allDecisions(): DecisionEntry[] {
    return newestFirst(this.views.map((view) => this.decisionLog(view.task.id)));
  }

  chatParser(run: RunRecord): ChatLogParser | undefined {
    return run.runner === undefined ? undefined : new FakeRunner().chatParser();
  }

  drive(): never {
    throw new Error('not used');
  }
}
