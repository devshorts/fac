import { onTestFinished } from 'vitest';

import type { TaskState } from '../tasks/task-state.js';

import { InboxRunChannel } from '../engine/driver-run-channel.js';
import { TaskRecord } from '../engine/driver-task-record.js';
import { DriverHarness } from './driver-harness.js';

/** The inbox channel of a new task and a way to send it messages; the running test removes its repository. */
export class InboxChannelFixture {
  readonly h: DriverHarness;
  readonly source: InboxRunChannel;
  readonly task: TaskState;

  constructor() {
    this.h = DriverHarness.create({
      workflow: { stages: [{ name: 'ship', description: 'Ship', run: 'true' }] },
      personas: [],
    });

    onTestFinished(() => this.h.dispose());

    const { store, repo, env } = this.h;
    this.task = this.h.newTask();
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
