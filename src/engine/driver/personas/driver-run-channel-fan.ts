import type { RunControl } from '../../../runners/runner.js';
import type { StageRunChannel } from './driver-run-channel.js';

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

class MessageBranch implements StageRunChannel {
  closed = false;
  readonly queue: FannedMessage[] = [];
  private taken: FannedMessage[] = [];

  constructor(private readonly hub: FanHub) {}

  /** Its run ended: it takes nothing more; messages it has not taken wait for the fan to settle. */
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
    if (this.queue.length > 0 && this.control() !== 'continue') {
      return [];
    }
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
  private readonly fanned: readonly MessageBranch[];
  private readonly messages: FannedMessage[] = [];
  private readonly reasons = new Set<string>();

  private constructor(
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
      fan.fanned.map(async (branch, index) => {
        const result = await start(items[index] as Item, branch);
        branch.close();

        return result;
      })
    );

    fan.settle();

    return results;
  }

  private pull(): void {
    const arrived = this.source.takeMessages().map(text => ({ text, undelivered: false }));
    this.messages.push(...arrived);

    for (const branch of this.fanned.filter(candidate => !candidate.closed)) {
      branch.queue.push(...arrived);
    }
  }

  /** Call once, after every run ended: returns each message that some branch did not deliver, once, in arrival order. */
  private settle(): void {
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
}
