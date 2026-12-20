import type { TerminalScreen } from '../tui/control/terminal-screen.js';

import { pollUntil } from '../env/poll-until.js';
import { systemEnv } from '../env/runtime-env.js';
import { systemTimerScheduler } from '../env/timer-scheduler.js';

/** Rows joined without separators, so text wrapped over rows stays contiguous. */
export function controlScreenText(screen: TerminalScreen): string {
  return screen.lines.map(runs => runs.map(run => run.text).join('')).join('');
}

export function waitForControlScreen(until: () => boolean): Promise<boolean> {
  return pollUntil({ env: systemEnv, timers: systemTimerScheduler }, { until, everyMs: 20, timeoutMs: 10_000 });
}
