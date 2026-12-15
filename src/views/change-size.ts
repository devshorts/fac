import type { TaskView } from '../engine/engine-contracts.js';
import type { FileChange, WorktreeChanges } from '../git/git-service.js';

export interface DiffTotals {
  readonly files: number;
  readonly insertions: number;
  readonly deletions: number;
}

/** WorktreeChanges reduced to one total per side. */
export interface ChangeSize {
  readonly committed: DiffTotals;
  readonly uncommitted: DiffTotals;
}

/** Adds up the line counts of the files. */
export function sumDiffTotals(files: readonly Pick<FileChange, 'insertions' | 'deletions'>[]): DiffTotals {
  return {
    files: files.length,
    insertions: files.reduce((sum, file) => sum + file.insertions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
  };
}

export function summarizeChanges(changes: WorktreeChanges): ChangeSize {
  return { committed: sumDiffTotals(changes.committed), uncommitted: sumDiffTotals(changes.uncommitted) };
}

/** "12 files +340 -80", or "1 file +2 -0". */
export function diffTotalsLabel(diff: DiffTotals): string {
  return `${diff.files} ${diff.files === 1 ? 'file' : 'files'} +${diff.insertions} -${diff.deletions}`;
}

/** Changes only when the task or its number of ended runs changes, so change size is re-read when a run ends. */
export function changeSizeKey(view: TaskView): string {
  return `${view.task.id}:${view.task.runs.filter((run) => run.endedAt !== undefined).length}`;
}
