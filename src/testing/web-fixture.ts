import type { GateQuestions } from '../tasks/gate-questions.js';
import type { RunRecord, TaskState } from '../tasks/task-state.js';
import type { DriverHarness } from './driver-harness.js';

import { GateFixture } from './gate-fixture.js';

export const HOSTILE_BRIEF = '# Hostile\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n';
export const BLOCKED_NOTE = 'build failed twice; see review.md';
const SYNTHESIZE_MS = 60_000;

/** Fields a driver sets on a task that waits at a gate. */
export type GateTaskFields = Partial<Pick<TaskState, 'beforeGateFailed' | 'gateHeldByFac' | 'note'>>;

/**
 * Four tasks over GateFixture.harness(): T-001 awaits the synthesize gate with a valid gate.json, T-002 was never
 * started, T-003's brief holds raw HTML, and T-004 is blocked with a note. Small tasks skip synthesize; all four are
 * unsized, so they run it.
 */
export class WebFixture {
  get app() {
    return this.h.app;
  }

  private constructor(readonly h: DriverHarness) {}

  /** `gate` is T-001's; defaults to GateFixture.validGate(). `gateTask` is saved over T-001 once it waits. */
  static async create(
    gate: GateQuestions = GateFixture.validGate(),
    gateTask: GateTaskFields = {}
  ): Promise<WebFixture> {
    const h = GateFixture.harness({ sizes: ['medium', 'large'] });
    const awaiting = await GateFixture.awaitingTask(h, { 'gate.json': JSON.stringify(gate) });
    h.store.save({ ...awaiting, ...gateTask });
    h.newTask('Idle task');
    const hostile = h.newTask('Hostile brief');
    h.store.writeTaskFile(hostile.id, 'brief.md', HOSTILE_BRIEF);
    const blocked = h.newTask('Blocked task');
    h.store.save({ ...blocked, status: 'blocked', note: BLOCKED_NOTE });

    return new WebFixture(h);
  }

  /** Blocks the task in `build` as a small task, whose stages leave out synthesize. */
  blockSmallBuild(taskId: string): void {
    this.h.store.save({
      ...this.h.task(taskId),
      stage: 'build',
      status: 'blocked',
      size: { value: 'small', source: 'given' },
    });
  }

  dispose(): Promise<void> {
    return this.h.dispose();
  }

  /** Rewrites the task's state.yaml with a new title, as a driver would. */
  retitle(taskId: string, title: string): void {
    this.h.store.save({ ...this.h.task(taskId), title });
  }

  /**
   * Puts the task in `build` under a live driver: a finished 60 s synthesize run, then an open build run. Returns the
   * start of the open run. This process holds the driver lock until dispose().
   */
  startBuild(taskId: string): Date {
    this.h.lock(taskId);

    // Read after the lock: a run that starts before its driver counts as left open by an earlier one.
    const startedAt = this.h.env.now();

    const synthesized: RunRecord = {
      runId: 'synthesize-1',
      stage: 'synthesize',
      kind: 'persona',
      persona: 'synthesizer',
      startedAt: new Date(startedAt.getTime() - SYNTHESIZE_MS).toISOString(),
      endedAt: startedAt.toISOString(),
      durationMs: SYNTHESIZE_MS,
      exitCode: 0,
    };

    const building: RunRecord = {
      runId: 'build-1',
      stage: 'build',
      kind: 'persona',
      persona: 'builder',
      startedAt: startedAt.toISOString(),
    };

    this.h.store.save({
      ...this.h.task(taskId),
      stage: 'build',
      status: 'running',
      runs: [synthesized, building],
    });

    return startedAt;
  }

  task(taskId: string): TaskState {
    return this.h.task(taskId);
  }
}
