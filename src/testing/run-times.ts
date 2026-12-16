import type { RunRecord } from '../tasks/task-state.js';

const START_MS = Date.parse('2026-01-01T10:00:00.000Z');

export interface RunTimesInput extends Partial<RunRecord> {
  readonly stage: string;
  /** Seconds after the fixture's start. */
  readonly from: number;
  /** Seconds after the fixture's start; absent: the run is open. */
  readonly to?: number;
}

/** Run records and times given as seconds after one fixed start, 2026-01-01T10:00:00Z. */
export const RunTimes = {
  at(seconds: number): Date {
    return new Date(START_MS + seconds * 1000);
  },

  iso(seconds: number): string {
    return RunTimes.at(seconds).toISOString();
  },

  /** A run with exit code 0 once it ended; a persona run when it names a persona, else a command run. */
  run({ from, to, ...record }: RunTimesInput): RunRecord {
    const ended = to === undefined ? {} : { endedAt: RunTimes.iso(to), durationMs: (to - from) * 1000, exitCode: 0 };

    return {
      runId: [record.stage, record.persona, from].filter(part => part !== undefined).join('-'),
      kind: record.persona === undefined ? 'command' : 'persona',
      startedAt: RunTimes.iso(from),
      ...ended,
      ...record,
    };
  },
};
