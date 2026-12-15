import type { FileChange } from './git-service.js';

export interface DiffTotals {
  readonly files: number;
  readonly insertions: number;
  readonly deletions: number;
}

/** Adds up the line counts of the files. */
export function sumDiffTotals(files: readonly Pick<FileChange, 'deletions' | 'insertions'>[]): DiffTotals {
  return {
    files: files.length,
    insertions: files.reduce((sum, file) => sum + file.insertions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
  };
}
