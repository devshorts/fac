import type { TaskState } from '../tasks/task-state.js';
import type { DriverHarness } from './driver-harness.js';

import { GateFixture } from './gate-fixture.js';

export const HOSTILE_BRIEF = '# Hostile\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n';
export const BLOCKED_NOTE = 'build failed twice; see review.md';

/**
 * Four tasks over GateFixture.harness(): T-001 awaits the synthesize gate with a valid gate.json, T-002 was never
 * started, T-003's brief holds raw HTML, and T-004 is blocked with a note.
 */
export class WebFixture {
  get app() {
    return this.h.app;
  }

  private constructor(readonly h: DriverHarness) {}

  static async create(): Promise<WebFixture> {
    const h = GateFixture.harness();
    await GateFixture.awaitingTask(h, { 'gate.json': GateFixture.validGateFile() });
    h.newTask('Idle task');
    const hostile = h.newTask('Hostile brief');
    h.store.writeTaskFile(hostile.id, 'brief.md', HOSTILE_BRIEF);
    const blocked = h.newTask('Blocked task');
    h.store.save({ ...blocked, status: 'blocked', note: BLOCKED_NOTE });

    return new WebFixture(h);
  }

  dispose(): Promise<void> {
    return this.h.dispose();
  }

  /** Rewrites the task's state.yaml with a new title, as a driver would. */
  retitle(taskId: string, title: string): void {
    this.h.store.save({ ...this.h.task(taskId), title });
  }

  task(taskId: string): TaskState {
    return this.h.task(taskId);
  }
}
