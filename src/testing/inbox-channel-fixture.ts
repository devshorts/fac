import { onTestFinished } from 'vitest';

import type { TaskState, TaskStatus } from '../tasks/task-state.js';

import { TaskRecord } from '../engine/driver/driver-task-record.js';
import { InboxRunChannel } from '../engine/driver/personas/driver-run-channel.js';
import { DriverHarness } from './driver-harness.js';

/** The inbox channel of a new task and a way to send it messages; the running test removes its repository. */
export class InboxChannelFixture {
  readonly h: DriverHarness;
  readonly source: InboxRunChannel;
  readonly task: TaskState;

  /** `status` is the status the driver finds; defaults to that of a new task. */
  constructor(status: TaskStatus = 'ready') {
    this.h = DriverHarness.create({
      workflow: { stages: [{ name: 'ship', description: 'Ship', run: 'true' }] },
      personas: [],
    });

    onTestFinished(() => this.h.dispose());

    const { store, repo, env } = this.h;
    store.save({ ...this.h.newTask(), status });
    this.task = this.h.task('T-001');
    const record = new TaskRecord({ store, paths: repo.paths, env, halted: () => false }, this.task);
    this.source = new InboxRunChannel(store, record);
  }

  /** Texts of the leftover messages, and the type of any other leftover event. */
  leftovers(): string[] {
    return this.source.leftovers().map(event => (event.type === 'message' ? event.text : event.type));
  }

  say(...texts: string[]): void {
    for (const text of texts) {
      this.h.append(this.task.id, { type: 'message', text, at: this.h.at() });
    }
  }
}
