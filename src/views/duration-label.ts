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

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}
