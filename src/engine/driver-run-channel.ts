import type { RunChannel, RunControl } from '../runners/runner.js';
import type { InboxEvent } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';
import type { TaskRecord } from './driver-task-record.js';

import { latestTitle } from '../tasks/task-title.js';
import { nextControl } from './run-control.js';

export interface StageRunChannel extends RunChannel {
  /** Puts back texts taken from this channel. reason: why delivery failed; absent when no delivery was tried. */
  returnUndelivered(input: { texts: readonly string[]; reason?: string }): void;
}

/**
 * Feeds inbox events that arrive during a live run to the runner. Messages are handed over through takeMessages;
 * pause and stop become the control value. A cancel stops the run like stop and also stays in the leftovers, so the
 * driver applies it after the run. A rename is saved at once and goes to neither the runner nor the leftovers.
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
    this.record.update(task => ({ ...task, title: latestTitle(task.title, events), inboxCursor: nextCursor }));

    for (const event of events) {
      this.accept(event);
    }
  }
}

export interface FanBranch extends StageRunChannel {
  /** Its run ended: it takes nothing more; messages it has not taken wait for settle(). Idempotent. */
  close(): void;
}

interface FannedMessage {
  readonly text: string;
  undelivered: boolean;
}

/** What the branches of one fan share. */
interface FanHub {
  control(): RunControl;
  /** Moves the source's new messages to the queue of every open branch. */
  pull(): void;
  recordFailure(reason: string): void;
}

class MessageBranch implements FanBranch {
  closed = false;
  readonly queue: FannedMessage[] = [];
  private taken: FannedMessage[] = [];

  constructor(private readonly hub: FanHub) {}

  close(): void {
    this.closed = true;
  }

  control(): RunControl {
    return this.hub.control();
  }

  returnUndelivered({ texts, reason }: { texts: readonly string[]; reason?: string }): void {
    for (const text of texts.toReversed()) {
      const message = this.taken.findLast(candidate => candidate.text === text);
      if (message !== undefined) {
        message.undelivered = true;
        this.taken = this.taken.filter(candidate => candidate !== message);
      }
    }
    if (reason !== undefined) {
      this.hub.recordFailure(reason);
    }
  }

  takeMessages(): string[] {
    if (this.closed) {
      return [];
    }
    this.hub.pull();
    const messages = this.queue.splice(0);
    this.taken.push(...messages);

    return messages.map(message => message.text);
  }
}

/**
 * Shares one channel between runs that go on at the same time: every open branch gets its own copy of each message and
 * sees the same control value. A message that some branch did not deliver returns to the source once, so a run that did
 * take it may meet it again: a duplicate is better than a loss.
 */
export class RunChannelFan {
  readonly branches: readonly FanBranch[];
  private readonly fanned: readonly MessageBranch[];
  private readonly messages: FannedMessage[] = [];
  private readonly reasons = new Set<string>();

  constructor(
    private readonly source: StageRunChannel,
    count: number
  ) {
    const hub: FanHub = {
      control: () => source.control(),
      pull: () => {
        this.pull();
      },
      recordFailure: reason => this.reasons.add(reason),
    };

    this.fanned = Array.from({ length: count }, () => new MessageBranch(hub));
    this.branches = this.fanned;
  }

  /**
   * Starts one run per item at once, each on its own branch; closes a branch when its run ends; settles after the last.
   * Results keep item order. `start` must not reject.
   */
  static async runAll<Item, Result>(
    source: StageRunChannel,
    items: readonly Item[],
    start: (item: Item, channel: StageRunChannel) => Promise<Result>
  ): Promise<Result[]> {
    const fan = new RunChannelFan(source, items.length);

    const results = await Promise.all(
      fan.branches.map(async (branch, index) => {
        const result = await start(items[index] as Item, branch);
        branch.close();

        return result;
      })
    );

    fan.settle();

    return results;
  }

  /** Call once, after every run ended: returns each message that some branch did not deliver, once, in arrival order. */
  settle(): void {
    for (const message of this.fanned.flatMap(branch => branch.queue)) {
      message.undelivered = true;
    }
    const texts = this.messages.filter(message => message.undelivered).map(message => message.text);
    if (texts.length === 0) {
      return;
    }

    const reason = this.reasons.size === 0 ? undefined : [...this.reasons].join('; ');
    this.source.returnUndelivered({ texts, reason });
  }

  private pull(): void {
    const arrived = this.source.takeMessages().map(text => ({ text, undelivered: false }));
    this.messages.push(...arrived);

    for (const branch of this.fanned.filter(candidate => !candidate.closed)) {
      branch.queue.push(...arrived);
    }
  }
}
