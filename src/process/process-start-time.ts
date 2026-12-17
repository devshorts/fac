import { spawnSync } from 'node:child_process';

/** When the process started, to the second, as `ps` reports it. undefined when ps cannot say. */
export function processStartedAt(pid: number): Date | undefined {
  // The C locale gives a form Date.parse reads: "Wed Dec 16 09:39:51 2026".
  const result = spawnSync('env', ['LC_ALL=C', 'ps', '-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' });
  const startedMs = result.status === 0 ? Date.parse(result.stdout.trim()) : Number.NaN;

  return Number.isNaN(startedMs) ? undefined : new Date(startedMs);
}
