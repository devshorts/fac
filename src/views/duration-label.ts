/**
 * Rounds to whole seconds first. Under a minute: "42s"; under an hour: "4m05s"; otherwise "1h05m" (seconds dropped,
 * not rounded into minutes).
 */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.round(Math.max(0, ms) / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalSeconds < 3600) {
    return `${totalMinutes}m${pad2(seconds)}s`;
  }

  return `${Math.floor(totalMinutes / 60)}h${pad2(totalMinutes % 60)}m`;
}

/** Below this, one decimal of seconds still reads under a minute. */
const TENTHS_BELOW_MS = 59_950;

/** "350ms" under 1s; "2.4s" (one decimal) under a minute; formatDuration(ms) from there on. */
export function formatToolDuration(ms: number): string {
  if (ms < 1000) {
    return `${String(Math.round(Math.max(0, ms)))}ms`;
  }

  return ms < TENTHS_BELOW_MS ? `${(ms / 1000).toFixed(1)}s` : formatDuration(ms);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}
