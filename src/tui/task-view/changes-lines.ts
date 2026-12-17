import type { DiffTotals } from '../../git/diff-totals.js';
import type { WorktreeChangesRead } from '../dashboard/use-worktree-changes.js';

import { type ChangesSummary, type DirectoryChanges, summarizeDirectories } from '../../views/change-directories.js';
import { diffTotalsParts } from '../../views/change-size.js';
import { span, type StyledLine } from '../text/styled-text.js';
import { terminalText } from '../text/terminal-text.js';
import { clipSpans, truncateText, wrapSpans } from '../text/word-wrap.js';

/** Directories listed before the rest are only counted. */
const DIRECTORIES_SHOWN = 3;
const GAP = '  ';

/** The body of the Changes card. `changes`: undefined until the first read ends. */
export function changesLines(changes: WorktreeChangesRead | undefined, width: number): StyledLine[] {
  const sentence = (text: string, tone: 'dim' | 'red' = 'dim') => wrapSpans([span(text, tone)], { width, indent: 0 });

  switch (changes?.kind) {
    case undefined:
      return sentence('Reading changes...');
    case 'no-worktree':
      return sentence('The worktree is gone.');
    case 'failed':
      return sentence('Could not read the changes.', 'red');
    case 'read': {
      const summary = summarizeDirectories(changes.changes);

      return summary.totals.files === 0 ? sentence('No changes yet.') : summaryLines(summary, width);
    }
  }
}

function summaryLines({ totals, directories }: ChangesSummary, width: number): StyledLine[] {
  const rest = directories.length - DIRECTORIES_SHOWN;
  const restText = rest === 1 ? '1 more directory' : `${rest} more directories`;

  const { files, insertions, deletions } = diffTotalsParts(totals);

  const total = [span(`${files}${GAP}`, 'text'), span(insertions, 'green'), span(' ', 'text'), span(deletions, 'red')];

  return [
    { spans: clipSpans(total, width) },
    ...directoryLines(directories.slice(0, DIRECTORIES_SHOWN), width),
    ...(rest > 0 ? [{ spans: clipSpans([span(restText, 'dim')], width) }] : []),
  ];
}

/** One row per directory with its counts in columns; a long name is cut before the counts. */
function directoryLines(directories: readonly DirectoryChanges[], width: number): StyledLine[] {
  const counts = countColumns(directories);
  const nameWidth = Math.max(width - GAP.length - (counts[0]?.length ?? 0), 0);
  const names = directories.map(({ directory }) => truncateText(terminalText(directory), nameWidth));
  const longest = Math.max(...names.map(name => name.length));

  return names.map((name, index) => ({
    spans: clipSpans([span(`${name.padEnd(longest)}${GAP}${counts[index] ?? ''}`, 'dim')], width),
  }));
}

/** `15 files  +746 -189` per item, every part aligned; all of one length. */
function countColumns(items: readonly DiffTotals[]): string[] {
  const parts = items.map(diffTotalsParts);
  const numbers = alignRight(items.map(({ files }) => String(files)));
  const added = alignRight(parts.map(({ insertions }) => insertions));
  const deleted = alignRight(parts.map(({ deletions }) => deletions));
  const words = parts.map(({ fileWord }) => fileWord);
  const wordWidth = Math.max(...words.map(word => word.length));

  return words.map(
    (word, index) => `${numbers[index]} ${word.padEnd(wordWidth)}${GAP}${added[index]} ${deleted[index]}`
  );
}

function alignRight(texts: readonly string[]): string[] {
  const width = Math.max(...texts.map(text => text.length));

  return texts.map(text => text.padStart(width));
}
