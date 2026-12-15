/** First line the pr and merge scripts print when the branch does not rebase cleanly; the conflicting files follow. */
export const REBASE_CONFLICT_PREFIX = 'rebase conflict:';
/** Line the scripts print after the conflicting files, before the base-branch commits since the merge base. */
export const BASE_COMMITS_PREFIX = 'commits on origin/';

export interface RebaseConflict {
  files: string[];
}

/** Undefined when no line starts with REBASE_CONFLICT_PREFIX. files: trimmed non-empty lines after that line,
 * up to the first line starting with BASE_COMMITS_PREFIX or the end. */
export function parseRebaseConflict(lines: readonly string[]): RebaseConflict | undefined {
  const header = lines.findIndex((line) => line.startsWith(REBASE_CONFLICT_PREFIX));
  if (header === -1) return undefined;

  const after = lines.slice(header + 1);
  const marker = after.findIndex((line) => line.startsWith(BASE_COMMITS_PREFIX));
  const listed = marker === -1 ? after : after.slice(0, marker);
  return { files: listed.map((line) => line.trim()).filter((line) => line !== '') };
}
