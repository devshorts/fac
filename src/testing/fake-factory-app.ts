import { vi } from 'vitest';

import { PersonaSchema, WorkflowSchema, type FactoryConfig } from '../config/schema.js';
import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import { formatCommandLogLine } from '../runners/log-format.js';
import type { ChatLogParser } from '../runners/runner.js';
import type { InboxEvent, RunRecord, TaskStatus } from '../tasks/task-state.js';
import { FakeRunner } from './fake-runner.js';

const NEEDS_YOU: ReadonlySet<TaskStatus> = new Set(['awaiting_gate', 'blocked', 'failed']);

export interface TaskViewOptions {
  status: TaskStatus;
  stage?: string;
  stale?: boolean;
  runs?: RunRecord[];
  note?: string;
}

/** A TaskView with defaults; needsYou = stale || status in {awaiting_gate, blocked, failed}, like the engine. */
export function taskView(id: string, options: TaskViewOptions): TaskView {
  const stale = options.stale ?? false;
  const runs = options.runs ?? [];
  return {
    task: {
      id,
      title: `Task ${id}`,
      branch: `factory/${id}`,
      worktree: `.factory/worktrees/${id}`,
      baseRef: 'abc123',
      stage: options.stage ?? 'plan',
      status: options.status,
      setupDone: true,
      loops: {},
      inboxCursor: 0,
      runs,
      ...(options.note === undefined ? {} : { note: options.note }),
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    driverAlive: options.status === 'running' && !stale,
    stale,
    lastRun: runs.at(-1),
    needsYou: stale || NEEDS_YOU.has(options.status),
    gate: 'if-needed',
  };
}

/** An agent run of the fake runner whose log is runs/<runId>.jsonl. */
export function agentRun(runId: string, options: { stage: string; persona: string; startedAt: string }): RunRecord {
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
export function commandRun(runId: string, options: { stage: string; startedAt: string; exitCode?: number }): RunRecord {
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

/** FactoryAppApi fake: vi.fn for mutating calls, fixed views, real FactoryPaths over a temp repo root. */
export class FakeFactoryApp implements FactoryAppApi {
  readonly approve = vi.fn<(taskId: string) => void>();
  readonly reply = vi.fn<(taskId: string, text: string) => void>();
  readonly say = vi.fn<(taskId: string, text: string) => void>((taskId, text) => {
    this.inbox.set(taskId, [...this.inboxEvents(taskId), { type: 'message', text, at: FAKE_SAY_AT }]);
  });
  readonly pause = vi.fn<(taskId: string) => void>();
  readonly stop = vi.fn<(taskId: string) => void>();
  readonly resume = vi.fn<(taskId: string) => void>();
  readonly clean = vi.fn<(taskId: string, options: { force: boolean }) => void>();
  readonly ensureDriver = vi.fn<(taskId: string) => void>();
  /** Inbox events per task id. */
  readonly inbox = new Map<string, InboxEvent[]>();

  constructor(
    readonly paths: FactoryPaths,
    private readonly views: TaskView[],
    readonly config: FactoryConfig = tuiTestConfig(),
  ) {}

  listTasks(): TaskView[] {
    return this.views;
  }

  getTask(taskId: string): TaskView {
    const view = this.views.find((candidate) => candidate.task.id === taskId);
    if (view === undefined) {
      throw new Error(`no ${taskId}`);
    }
    return view;
  }

  newTask(): never {
    throw new Error('not used');
  }

  gateQuestions(): never {
    throw new Error('not used');
  }

  answer(): never {
    throw new Error('not used');
  }

  resumeTarget(): undefined {
    return undefined;
  }

  formatLogLine(run: RunRecord, raw: string): string | undefined {
    return run.runner === undefined ? formatCommandLogLine(raw) : new FakeRunner().formatLogLine(raw);
  }

  inboxEvents(taskId: string): InboxEvent[] {
    return this.inbox.get(taskId) ?? [];
  }

  chatParser(run: RunRecord): ChatLogParser | undefined {
    return run.runner === undefined ? undefined : new FakeRunner().chatParser();
  }

  drive(): never {
    throw new Error('not used');
  }
}
