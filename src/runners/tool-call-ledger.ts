import type { ToolCallTiming } from './runner.js';

interface OpenCall {
  readonly line: number;
  readonly summary: string;
  readonly startMs: number | undefined;
  durationMs: number | undefined;
}

/** Calls in start order; a call is open until finish() gives it a duration. */
export class ToolCallLedger {
  private readonly started: OpenCall[] = [];

  calls(): ToolCallTiming[] {
    return this.started.map(({ line, summary, durationMs }) => ({ line, summary, durationMs }));
  }

  /** A missing stamp or a clock that stepped back leaves the duration unknown. */
  finish(index: number, endMs: number | undefined): void {
    const call = this.started[index];
    if (call?.startMs === undefined || endMs === undefined || endMs < call.startMs) {
      return;
    }
    call.durationMs = endMs - call.startMs;
  }

  start(line: number, summary: string, startMs: number | undefined): number {
    this.started.push({ line, summary, startMs, durationMs: undefined });

    return this.started.length - 1;
  }
}
