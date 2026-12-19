/** macOS answers EPERM, not ESRCH, when every member of the group is an unreaped zombie. */
const GROUP_GONE_CODES = new Set(['ESRCH', 'EPERM']);
const GROUP_PROBE_MS = 50;

/** Signals every member of the group led by pid; returns false when the group has no live member. */
export function signalProcessGroup(pid: number, signal: 0 | NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal);

    return true;
  } catch (error) {
    if (!GROUP_GONE_CODES.has((error as NodeJS.ErrnoException).code ?? '')) {
      throw error;
    }

    return false;
  }
}

/** The probe timer is unref'd, so a caller that must resume afterwards holds the event loop open itself. */
export async function waitForEmptyGroup(pid: number): Promise<void> {
  while (signalProcessGroup(pid, 0)) {
    await new Promise(resolve => setTimeout(resolve, GROUP_PROBE_MS).unref());
  }
}

/** Keeps the event loop alive until the returned function is called. */
export function holdEventLoop(): () => void {
  const keepAlive = setInterval(() => undefined, GROUP_PROBE_MS);

  return () => {
    clearInterval(keepAlive);
  };
}

/** Shell convention: a process killed by a signal reports 128 plus the signal number. */
export function signalExitCode(signalNumber: number): number {
  return 128 + signalNumber;
}

export interface TerminateGroupOptions {
  readonly pid: number;
  readonly signal: NodeJS.Signals;
  /** ms between the first signal and SIGKILL. */
  readonly graceMs: number;
  /** Resolves when the group leader has exited. */
  readonly exited: Promise<unknown>;
}

/** Background members outlive the leader, so the group is signalled even after the leader exited. */
export async function terminateProcessGroup({ pid, signal, graceMs, exited }: TerminateGroupOptions): Promise<void> {
  if (!signalProcessGroup(pid, signal)) {
    await exited;

    return;
  }
  const escalation = setTimeout(() => signalProcessGroup(pid, 'SIGKILL'), graceMs);
  const release = holdEventLoop();

  try {
    await exited;
    await waitForEmptyGroup(pid);
  } finally {
    clearTimeout(escalation);
    release();
  }
}
