/** Starts the line the pr and merge scripts print when the branch does not rebase cleanly; the conflicting files follow. */
export const REBASE_CONFLICT_PREFIX = 'rebase conflict:';
/** Line the scripts print directly before the REBASE_CONFLICT_PREFIX line; it tells the builder what to fix. */
export const CONFLICT_INSTRUCTION =
  'resolve this rebase conflict only; change nothing else; run the lint and type checks and the specs of the files you touched, not the full test suite';
/** Line the scripts print after the conflicting files, before the base-branch commits since the merge base. */
export const BASE_COMMITS_PREFIX = 'commits on origin/';

export interface RebaseConflict {
  files: string[];
  /** The scripts' whole report, for the builder: CONFLICT_INSTRUCTION when printed, then the header line to the end. */
  report: string[];
}

/** Undefined when no line starts with REBASE_CONFLICT_PREFIX; the last such line counts. files: trimmed non-empty lines
 * after that line, up to the first line starting with BASE_COMMITS_PREFIX or the end. */
export function parseRebaseConflict(lines: readonly string[]): RebaseConflict | undefined {
  const header = lines.findLastIndex(line => line.startsWith(REBASE_CONFLICT_PREFIX));
  if (header === -1) {
    return undefined;
  }

  const after = lines.slice(header + 1);
  const marker = after.findIndex(line => line.startsWith(BASE_COMMITS_PREFIX));
  const listed = marker === -1 ? after : after.slice(0, marker);
  const reportStart = lines[header - 1] === CONFLICT_INSTRUCTION ? header - 1 : header;

  return { files: listed.map(line => line.trim()).filter(line => line !== ''), report: lines.slice(reportStart) };
}
