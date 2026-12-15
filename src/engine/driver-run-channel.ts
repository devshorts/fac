import type { RunChannel, RunControl } from '../runners/runner.js';
import type { InboxEvent } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';
import type { TaskRecord } from './driver-task-record.js';

/**
 * Feeds inbox events that arrive during a live run to the runner. Messages are handed over through takeMessages;
 * pause and stop become the control value. Everything else, plus messages the run never took, is left for the
 * driver to apply after the run.
 */
export class InboxRunChannel implements RunChannel {
  private pending: InboxEvent[] = [];
  private requested: RunControl = 'continue';
  /** Kept apart from the record, which stops saving once the driver halts, so no event is accepted twice. */
  private cursor: number;

  constructor(
    private readonly store: TaskStore,
    private readonly record: TaskRecord,
  ) {
    this.cursor = record.state.inboxCursor;
  }

  takeMessages(): string[] {
    this.poll();
    const texts: string[] = [];
    this.pending = this.pending.filter((event) => {
      if (event.type !== 'message') return true;
      texts.push(event.text);
      return false;
    });
    return texts;
  }

  control(): RunControl {
    this.poll();
    return this.requested;
  }

  /** The pause or stop recorded during the run, including one read by the final leftovers() poll. */
  get haltRequested(): 'pause' | 'stop' | undefined {
    return this.requested === 'continue' ? undefined : this.requested;
  }

  /** Events the run did not consume, in arrival order. */
  leftovers(): InboxEvent[] {
    this.poll();
    return [...this.pending];
  }

  /** Leftovers plus the control request as an event, for runs that do not own a stage (chat). */
  leftoversWithControl(): InboxEvent[] {
    const events = this.leftovers();
    if (this.requested === 'continue') return events;
    return [...events, { type: this.requested, at: this.record.nowIso() }];
  }

  private poll(): void {
    const { events, nextCursor } = this.store.readInbox(this.record.taskId, this.cursor);
    if (nextCursor === this.cursor) return;

    this.cursor = nextCursor;
    this.record.update((task) => ({ ...task, inboxCursor: nextCursor }));
    for (const event of events) {
      this.accept(event);
    }
  }

  private accept(event: InboxEvent): void {
    if (event.type === 'stop') {
      this.requested = 'stop';
    } else if (event.type === 'pause') {
      this.requested = this.requested === 'stop' ? 'stop' : 'pause';
    } else {
      this.pending.push(event);
    }
  }
}
