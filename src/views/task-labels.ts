import type { ResumeTarget, TaskView } from '../engine/engine-contracts.js';

export function statusLabel(view: TaskView): string {
  return view.stale ? `${view.task.status} (stale)` : view.task.status;
}

export function gateLabel(view: TaskView): string {
  return view.gate ?? '-';
}

const SAFE_SHELL_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;

export function shellQuote(word: string): string {
  if (SAFE_SHELL_WORD.test(word)) {
    return word;
  }
  return `'${word.replaceAll("'", `'\\''`)}'`;
}

/** A command line that resumes the session from any terminal. */
export function resumeCommandLine(target: ResumeTarget): string {
  return `cd ${shellQuote(target.cwd)} && ${target.argv.map(shellQuote).join(' ')}`;
}
