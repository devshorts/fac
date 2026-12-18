import type { InboxEvent } from '../../tasks/task-state.js';
import type { TaskStore } from '../../tasks/task-store.js';

export interface UnreadEvent {
  event: InboxEvent;
  /** Inbox cursor just past this event's line. */
  cursor: number;
}

/** Reads inbox events one at a time, each with the cursor just past its own line. */
export class InboxReader {
  constructor(private readonly store: Pick<TaskStore, 'readInbox'>) {}

  /** The first unread event, or the cursor past any malformed trailing lines when there is none. */
  next(taskId: string, fromLine: number): UnreadEvent | { event: undefined; cursor: number } {
    const { events, nextCursor } = this.store.readInbox(taskId, fromLine);
    const event = events[0];
    if (event === undefined) {
      return { event, cursor: nextCursor };
    }

    const line = nextCursor - fromLine === events.length ? fromLine : this.firstEventLine(taskId, fromLine);

    return { event, cursor: line + 1 };
  }

  private count(taskId: string, fromLine: number): number {
    return this.store.readInbox(taskId, fromLine).events.length;
  }

  /**
   * readInbox skips malformed lines without saying where, so the first event's line is found by probing: it is the
   * first line whose removal drops the event count by one. The file is append-only, so probes only disagree if an
   * event is appended mid-scan, and then the scan repeats.
   */
  private firstEventLine(taskId: string, fromLine: number): number {
    for (;;) {
      const total = this.count(taskId, fromLine);
      let line = fromLine;
      while (this.count(taskId, line + 1) === total) {
        line += 1;
      }
      if (this.count(taskId, fromLine) === total) {
        return line;
      }
    }
  }
}
