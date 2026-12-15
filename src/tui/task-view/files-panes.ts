import type { FactoryError } from '../../engine/errors.js';
import { GitError } from '../../git/cli-git-service.js';
import { commitStateLabel, type ChangedFile, type ChangedHunk, type ChangeSet, type ChangeSource } from '../../views/changed-files.js';
import type { FilesLayout } from '../screen-layout.js';
import { EMPTY_LINE, plainLine, span, type Span, type StyledLine } from '../text/styled-text.js';
import { terminalText } from '../text/terminal-text.js';
import { clipSpans, ELLIPSIS, wrapSpans } from '../text/word-wrap.js';
import { changeListLines, changeSummaryLine, diffLines } from './changes-lines.js';
import type { ViewState } from './task-view-state.js';

/** The outcome of the last message sent from the Files tab, shown under the diff in place of the position. */
export interface FileChatStatus {
  readonly spans: readonly Span[];
  /** An error wraps onto up to three rows; anything else is clipped to one. */
  readonly error: boolean;
}

/** What App reads for the Files tab. */
export interface FilesTabData {
  readonly changes: ChangeSet | FactoryError;
  readonly message: FileChatStatus | undefined;
}

/** The diff card's content for the selected file, or a note when there is no diff to show. */
export interface DiffPane {
  readonly heading: { readonly title: string; readonly subtitle: string } | undefined;
  readonly lines: readonly StyledLine[];
  readonly file: ChangedFile | undefined;
  readonly hunk: ChangedHunk | undefined;
  readonly hunkRows: readonly number[];
  /** Diff rows drawn; 0 for a note. */
  readonly shown: number;
  /** Diff rows of the whole file. */
  readonly total: number;
}

/** What the Files tab draws. */
export interface FilesFrame {
  readonly list: readonly StyledLine[];
  readonly diff: DiffPane;
  readonly status: readonly StyledLine[];
}

const MAX_STATUS_ROWS = 3;
const NO_DIFF = { heading: undefined, file: undefined, hunk: undefined, hunkRows: [], shown: 0, total: 0 };

export function changedFilesOf(changes: ChangeSet | FactoryError): readonly ChangedFile[] {
  return 'files' in changes ? changes.files : [];
}

/** The list card's rows: the summary and the visible files, or why there are none. */
export function filesListLines(
  changes: ChangeSet | FactoryError,
  state: Pick<ViewState, 'change' | 'focus'>,
  layout: Pick<FilesLayout, 'listWidth' | 'listRows'>,
): StyledLine[] {
  const { listWidth: width, listRows: rows } = layout;
  if (!('files' in changes)) return [plainLine('Could not read the changes.', 'red')];
  if (changes.source.kind === 'gone') return [plainLine('No changes to show.', 'dim')];
  const summary = changeSummaryLine(changes, width);
  if (changes.files.length === 0) return [summary, plainLine('No changes yet.', 'dim')];
  return [summary, ...changeListLines(changes.files, { selected: state.change, focused: state.focus === 'panel', width, rows })];
}

function noChangesText(source: ChangeSource): string {
  switch (source.kind) {
    case 'worktree':
      return `The branch and worktree match ${source.base}.`;
    case 'branch':
      return `The worktree was cleaned up and ${source.branch} has no changes.`;
    case 'gone':
      return 'The worktree was cleaned up and the branch is gone.';
  }
}

function errorLines(error: FactoryError, width: number): StyledLine[] {
  const message = error instanceof GitError && error.stderr.trim().length > 0 ? error.stderr.trim() : error.message;
  const rows = message.split('\n').flatMap((line) => wrapSpans([span(terminalText(line), 'red')], { width, indent: 0 }));
  return [...rows, plainLine('u retries.', 'dim')];
}

function statusWords(file: ChangedFile): string {
  return file.status === 'renamed' ? `renamed from ${terminalText(file.oldPath ?? '')}` : file.status;
}

/** Why a changed file has no hunks. */
function noHunksText(file: ChangedFile): string {
  if (file.binary) return 'Binary file changed.';
  if (file.status === 'renamed') return 'Renamed with no content changes.';
  return file.status === 'modified' ? 'Only the file mode changed.' : 'Empty file.';
}

export function diffPane(
  changes: ChangeSet | FactoryError,
  state: Pick<ViewState, 'change' | 'hunk' | 'diffLimit'>,
  width: number,
): DiffPane {
  if (!('files' in changes)) return { ...NO_DIFF, lines: errorLines(changes, width) };
  const file = changes.files[state.change];
  if (file === undefined) {
    return { ...NO_DIFF, lines: wrapSpans([span(noChangesText(changes.source), 'dim')], { width, indent: 0 }) };
  }

  const heading = { title: terminalText(file.path), subtitle: `${statusWords(file)}, ${commitStateLabel(file.commit)}` };
  if (file.hunks.length === 0) return { ...NO_DIFF, heading, file, lines: [plainLine(noHunksText(file), 'dim')] };
  const diff = diffLines(file, { width, limit: state.diffLimit, selectedHunk: state.hunk });
  return { ...diff, heading, file, hunk: file.hunks[state.hunk] };
}

/** The rows of a message: an error wrapped and cut at MAX_STATUS_ROWS, anything else on one row. */
function messageLines({ spans, error }: FileChatStatus, width: number): StyledLine[] {
  if (!error) return [{ spans: clipSpans(spans, width) }];
  const rows = wrapSpans(spans, { width, indent: 0 });
  if (rows.length <= MAX_STATUS_ROWS) return rows;
  const last = rows[MAX_STATUS_ROWS - 1] ?? EMPTY_LINE;
  const cut = [...clipSpans(last.spans, width - ELLIPSIS.length), span(ELLIPSIS, 'red')];
  return [...rows.slice(0, MAX_STATUS_ROWS - 1), { spans: cut }];
}

/** Rows the status takes under the diff. */
export function statusRowCount(message: FileChatStatus | undefined, width: number): number {
  return message === undefined ? 1 : messageLines(message, width).length;
}

function positionText(pane: DiffPane, window: { hunk: number; scroll: number; viewport: number }): string {
  const hunks = pane.file?.hunks.length ?? 0;
  if (hunks === 0) return '';
  const last = Math.min(window.scroll + window.viewport, pane.shown);
  const first = Math.min(window.scroll + 1, last);
  return `hunk ${window.hunk + 1} of ${hunks}   lines ${first}-${last} of ${pane.total}`;
}

/** The rows under the diff: the last message's outcome, else the selected hunk and the diff rows on screen. */
export function filesStatusLines(
  { changes, message }: FilesTabData,
  request: { pane: DiffPane; state: Pick<ViewState, 'hunk'>; width: number; scroll: number; viewport: number },
): StyledLine[] {
  const { pane, state, width, scroll, viewport } = request;
  if (message !== undefined) return messageLines(message, width);
  const branchShown = 'files' in changes && changes.source.kind === 'branch' && pane.file !== undefined;
  const parts = [positionText(pane, { hunk: state.hunk, scroll, viewport }), branchShown ? 'worktree removed; showing the branch' : ''];
  const text = parts.filter((part) => part.length > 0).join('   ');
  return [{ spans: clipSpans([span(text, 'dim')], width) }];
}

export function filesFrame(
  data: FilesTabData,
  request: { diff: DiffPane; state: ViewState; scroll: number; layout: FilesLayout },
): FilesFrame {
  const { diff, state, scroll, layout } = request;
  return {
    list: filesListLines(data.changes, state, layout),
    diff,
    status: filesStatusLines(data, { pane: diff, state, width: layout.diffWidth, scroll, viewport: layout.diffViewport }),
  };
}
