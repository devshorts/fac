import type { RunChannel, RunControl } from '../../../runners/runner.js';
import type { InboxEvent } from '../../../tasks/task-state.js';
import type { TaskStore } from '../../../tasks/task-store.js';
import type { TaskRecord } from '../driver-task-record.js';

import { latestTitle } from '../../../tasks/task-title.js';
import { withBrainstormRequests } from '../../transitions/brainstorm-hold.js';
import { nextControl } from '../run-control.js';

type HaltEvent = Extract<InboxEvent, { type: 'pause' | 'stop' }>;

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

  /**
   * The pause or stop recorded during the run, including one read by the final leftovers() poll. A pause is the event as
   * written, so its source and reason reach the task note; a stop or cancel yields a stop event.
   */
  get haltRequested(): HaltEvent | undefined {
    if (this.requested === 'stop') {
      return { type: 'stop', at: this.record.nowIso() };
    }

    return this.requested === 'pause' ? this.pauseEvent : undefined;
  }

  /** Kept apart from the record, which stops saving once the driver halts, so no event is accepted twice. */
  private cursor: number;
  private pauseEvent: Extract<InboxEvent, { type: 'pause' }> | undefined;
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
    const halt = this.haltRequested;

    return halt === undefined ? events : [...events, halt];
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
    if (this.requested !== 'continue') {
      return [];
    }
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
    const next = nextControl(this.requested, event);
    if (event.type === 'pause' && next === 'pause') {
      this.pauseEvent = event;
    }
    this.requested = next;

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
