import type { RunChannel, RunControl } from '../runners/runner.js';
import type { InboxEvent } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';
import type { TaskRecord } from './driver-task-record.js';

import { latestTitle } from '../tasks/task-title.js';
import { withBrainstormRequests } from './brainstorm-hold.js';
import { nextControl } from './run-control.js';

export interface StageRunChannel extends RunChannel {
  /** Puts back texts taken from this channel. reason: why delivery failed; absent when no delivery was tried. */
  returnUndelivered(input: { texts: readonly string[]; reason?: string }): void;
}

/**
 * Feeds inbox events that arrive during a live run to the runner. Messages are handed over through takeMessages;
 * pause and stop become the control value. A cancel stops the run like stop and also stays in the leftovers, so the
 * driver applies it after the run. A rename is saved at once and goes to neither the runner nor the leftovers, and so is
 * a brainstorm toggle while the task is running; during a chat on a resting task it stays in the leftovers.
 * Everything else, plus messages the run never took, is left for the driver to apply after the run.
 */
export class InboxRunChannel implements StageRunChannel {
  /** Reason the last late delivery failed; undefined when every delivery succeeded or none ran. */
  get deliveryFailure(): string | undefined {
    return this.undeliveredReason;
  }

  /** The pause or stop recorded during the run, including one read by the final leftovers() poll. */
  get haltRequested(): 'pause' | 'stop' | undefined {
    return this.requested === 'continue' ? undefined : this.requested;
  }

  /** Kept apart from the record, which stops saving once the driver halts, so no event is accepted twice. */
  private cursor: number;
  private pending: InboxEvent[] = [];

  private requested: RunControl = 'continue';

  private undeliveredReason: string | undefined;

  constructor(
    private readonly store: TaskStore,
    private readonly record: TaskRecord
  ) {
    this.cursor = record.state.inboxCursor;
  }

  control(): RunControl {
    this.poll();

    return this.requested;
  }

  /** Events the run did not consume, in arrival order. */
  leftovers(): InboxEvent[] {
    this.poll();

    return [...this.pending];
  }

  /** Leftovers plus the control request as an event, for runs that do not own a stage (chat). */
  leftoversWithControl(): InboxEvent[] {
    const events = this.leftovers();
    if (this.requested === 'continue') {
      return events;
    }

    return [...events, { type: this.requested, at: this.record.nowIso() }];
  }

  /** Puts the messages back at the front of the leftovers, in their original order. */
  returnUndelivered(input: { texts: readonly string[]; reason?: string }): void {
    const at = this.record.nowIso();
    const events: InboxEvent[] = input.texts.map(text => ({ type: 'message', text, at }));
    this.pending = [...events, ...this.pending];
    this.undeliveredReason = input.reason ?? this.undeliveredReason;
  }

  takeMessages(): string[] {
    this.poll();
    const texts: string[] = [];

    this.pending = this.pending.filter(event => {
      if (event.type !== 'message') {
        return true;
      }
      texts.push(event.text);

      return false;
    });

    return texts;
  }

  private accept(event: InboxEvent): void {
    this.requested = nextControl(this.requested, event);

    if (event.type !== 'stop' && event.type !== 'pause' && event.type !== 'rename') {
      this.pending.push(event);
    }
  }

  private poll(): void {
    const { events, nextCursor } = this.store.readInbox(this.record.taskId, this.cursor);
    if (nextCursor === this.cursor) {
      return;
    }

    this.cursor = nextCursor;
    const running = this.record.state.status === 'running';

    this.record.update(task => ({
      ...(running ? withBrainstormRequests(task, events) : task),
      title: latestTitle(task.title, events),
      inboxCursor: nextCursor,
    }));

    for (const event of events.filter(({ type }) => !(running && type === 'brainstorm'))) {
      this.accept(event);
    }
  }
}
