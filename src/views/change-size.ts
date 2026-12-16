import type { TaskView } from '../engine/engine-contracts.js';
import type { WorktreeChanges } from '../git/git-service.js';

import { type DiffTotals, sumDiffTotals } from '../git/diff-totals.js';

/** WorktreeChanges reduced to one total per side. */
export interface ChangeSize {
  readonly committed: DiffTotals;
  readonly uncommitted: DiffTotals;
}

export function summarizeChanges(changes: WorktreeChanges): ChangeSize {
  return { committed: sumDiffTotals(changes.committed), uncommitted: sumDiffTotals(changes.uncommitted) };
}

/** The pieces of diffTotalsLabel, for a caller that styles each one. */
export interface DiffTotalsParts {
  /** "12 files" or "1 file". */
  readonly files: string;
  /** "files" or "file". */
  readonly fileWord: string;
  /** "+340". */
  readonly insertions: string;
  /** "-80". */
  readonly deletions: string;
}

export function diffTotalsParts({ files, insertions, deletions }: DiffTotals): DiffTotalsParts {
  const fileWord = files === 1 ? 'file' : 'files';

  return {
    files: `${files} ${fileWord}`,
    fileWord,
    insertions: `+${insertions}`,
    deletions: `-${deletions}`,
  };
}

/** "12 files +340 -80", or "1 file +2 -0". */
export function diffTotalsLabel(diff: DiffTotals): string {
  const { files, insertions, deletions } = diffTotalsParts(diff);

  return `${files} ${insertions} ${deletions}`;
}

/** Changes only when the task or its number of ended runs changes, so change size is re-read when a run ends. */
export function changeSizeKey(view: TaskView): string {
  return `${view.task.id}:${view.task.runs.filter(run => run.endedAt !== undefined).length}`;
}
