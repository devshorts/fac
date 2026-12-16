import { spawnSync } from 'node:child_process';

const PGREP_NO_MATCH = 1;

function groupCandidates(pgid: number): number[] {
  const result = spawnSync('pgrep', ['-g', String(pgid)], { encoding: 'utf8' });
  if (result.status === PGREP_NO_MATCH) {
    return [];
  }
  if (result.status !== 0) {
    throw new Error(`pgrep -g ${pgid} failed: ${result.error?.message ?? result.stderr}`);
  }

  return result.stdout
    .split('\n')
    .filter(line => line.trim().length > 0)
    .map(Number);
}

function isLiveProcess(pid: number): boolean {
  const result = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  const state = result.stdout.trim();

  return result.status === 0 && state.length > 0 && !state.startsWith('Z');
}

/**
 * Pids of live, non-zombie processes in process group `pgid`. Zombies are dropped because ChildGroup treats a group
 * of unreaped zombies as gone.
 */
export function processGroupMembers(pgid: number): number[] {
  return groupCandidates(pgid).filter(isLiveProcess);
}
