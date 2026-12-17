import type { GateTalkControl } from '../tui/gate-talk/gate-talk-keys.js';

/** Records what the key handlers ask of the talk pane. */
export class RecordingGateTalk implements GateTalkControl {
  focuses = 0;
  leaves = 0;
  readonly scrolls: (-1 | 1)[] = [];

  constructor(readonly noAgent = false) {}

  focus(): void {
    this.focuses += 1;
  }

  leave(): void {
    this.leaves += 1;
  }

  scrollBy(lines: -1 | 1): void {
    this.scrolls.push(lines);
  }
}
