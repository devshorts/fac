import type { ChangedFile, ChangedHunk, ChangeSource } from '../../../git/change-set.js';
import type { ViewState } from '../task-view-state.js';
import type { ChangesRead } from './changes-read.js';

import { commitStateLabel } from '../../../views/changed-files.js';
import { filesDiffWidth, type FilesLayout, type FilesTabRows } from '../../screen-layout.js';
import { noMatchText } from '../../text-search.js';
import { plainLine, span, type Span, type StyledLine } from '../../text/styled-text.js';
import { terminalText } from '../../text/terminal-text.js';
import { clipSpans, cutLines, wrapSpans } from '../../text/word-wrap.js';
import { type ChangeTreeRow, changeTreeRows, changeTreeWindow, cursorIndex } from './change-tree.js';
import { diffLines } from './diff-lines.js';
import { changeListLines, changeSummaryLine, searchSummaryLine } from './file-list-lines.js';
import { resolveChange, resolveCursor } from './files-transitions.js';

/** The outcome of the last message sent from the Files tab, shown under the diff in place of the position. */
export interface FileChatStatus {
  readonly spans: readonly Span[];
  /** An error wraps onto up to three rows; anything else is clipped to one. */
  readonly error: boolean;
}

/** The keys the Files tab names in its text; undefined when none is bound. */
export interface FilesKeyNames {
  readonly reload: string | undefined;
  readonly showMore: string | undefined;
}

/** What App reads for the Files tab. */
export interface FilesTabData {
  readonly changes: ChangesRead;
  readonly message: FileChatStatus | undefined;
  readonly keys: FilesKeyNames;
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
  /** Index in FilesSelection.tree of each visible list line under the summary. */
  readonly listItems: readonly number[];
  readonly diff: DiffPane;
  readonly status: readonly StyledLine[];
}

const MAX_STATUS_ROWS = 3;
const NO_DIFF = { heading: undefined, file: undefined, hunk: undefined, hunkRows: [], shown: 0, total: 0 };

const READING_LINE = plainLine('Reading the changes...', 'dim');

function changedFilesOf(changes: ChangesRead): readonly ChangedFile[] {
  return changes.kind === 'read' ? changes.set.files : [];
}

/** The list card's rows: the summary and the visible files, or why there are none. */
export function filesListLines(
  changes: ChangesRead,
  state: ViewState,
  layout: Pick<FilesLayout, 'listRows' | 'listWidth'> & { readonly tree: readonly ChangeTreeRow[] }
): StyledLine[] {
  const { listWidth: width, listRows: rows, tree } = layout;
  if (changes.kind === 'loading') {
    return [READING_LINE];
  }
  if (changes.kind === 'failed') {
    return [plainLine('Could not read the changes.', 'red')];
  }
  const { set } = changes;
  if (set.source.kind === 'gone') {
    return [plainLine('No changes to show.', 'dim')];
  }
  if (set.files.length === 0) {
    return [changeSummaryLine(set, width), plainLine('No changes yet.', 'dim')];
  }
  const cursor = cursorIndex(tree, state);
  const lines = changeListLines(set.files, { tree, cursor, focused: state.focus === 'panel', width, rows });
  const text = state.changeSearch;
  if (text === '') {
    return [changeSummaryLine(set, width), ...lines];
  }
  const matches = tree.filter(row => row.kind === 'file').length;
  const summary = searchSummaryLine({ matches, total: set.files.length }, text, width);

  return matches === 0 ? [summary, plainLine(noMatchText('file', { text, width }), 'dim')] : [summary, ...lines];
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

function failureLines(message: string, reloadKey: string | undefined, width: number): StyledLine[] {
  const rows = message.split('\n').flatMap(line => wrapSpans([span(terminalText(line), 'red')], { width, indent: 0 }));

  return reloadKey === undefined ? rows : [...rows, plainLine(`${reloadKey} retries.`, 'dim')];
}

function statusWords(file: ChangedFile): string {
  return file.status === 'renamed' ? `renamed from ${terminalText(file.oldPath ?? '')}` : file.status;
}

/** Why a changed file has no hunks. */
function noHunksText(file: ChangedFile): string {
  if (file.binary) {
    return 'Binary file changed.';
  }
  if (file.status === 'renamed') {
    return 'Renamed with no content changes.';
  }

  return file.status === 'modified' ? 'Only the file mode changed.' : 'Empty file.';
}

export function diffPane(
  { changes, keys }: Pick<FilesTabData, 'changes' | 'keys'>,
  state: Pick<ViewState, 'change' | 'diffLimit' | 'hunk'>,
  width: number
): DiffPane {
  if (changes.kind === 'loading') {
    return { ...NO_DIFF, lines: [READING_LINE] };
  }
  if (changes.kind === 'failed') {
    return { ...NO_DIFF, lines: failureLines(changes.message, keys.reload, width) };
  }
  const { files, source } = changes.set;
  const file = files[state.change];
  if (file === undefined) {
    return { ...NO_DIFF, lines: wrapSpans([span(noChangesText(source), 'dim')], { width, indent: 0 }) };
  }

  const heading = {
    title: terminalText(file.path),
    subtitle: `${statusWords(file)}, ${commitStateLabel(file.commit)}`,
  };

  if (file.hunks.length === 0) {
    return { ...NO_DIFF, heading, file, lines: [plainLine(noHunksText(file), 'dim')] };
  }
  const diff = diffLines(file, { width, limit: state.diffLimit, selectedHunk: state.hunk, moreKey: keys.showMore });

  return { ...diff, heading, file, hunk: file.hunks[state.hunk] };
}

/** The rows of a message: an error wrapped and cut at MAX_STATUS_ROWS, anything else on one row. */
function messageLines({ spans, error }: FileChatStatus, width: number): StyledLine[] {
  if (!error) {
    return [{ spans: clipSpans(spans, width) }];
  }

  return cutLines(wrapSpans(spans, { width, indent: 0 }), { rows: MAX_STATUS_ROWS, width });
}

/** Rows the status takes under the diff. */
function statusRowCount(message: FileChatStatus | undefined, width: number): number {
  return message === undefined ? 1 : messageLines(message, width).length;
}

function positionText(pane: DiffPane, window: { hunk: number; scroll: number; viewport: number }): string {
  const hunks = pane.file?.hunks.length ?? 0;
  if (hunks === 0) {
    return '';
  }
  const last = Math.min(window.scroll + window.viewport, pane.shown);
  const first = Math.min(window.scroll + 1, last);

  return `hunk ${window.hunk + 1} of ${hunks}   lines ${first}-${last} of ${pane.total}`;
}

/** The rows under the diff: the last message's outcome, else the selected hunk and the diff rows on screen. */
export function filesStatusLines(
  { changes, message }: FilesTabData,
  request: { pane: DiffPane; state: Pick<ViewState, 'hunk'>; width: number; scroll: number; viewport: number }
): StyledLine[] {
  const { pane, state, width, scroll, viewport } = request;
  if (message !== undefined) {
    return messageLines(message, width);
  }
  const branchShown = changes.kind === 'read' && changes.set.source.kind === 'branch' && pane.file !== undefined;

  const parts = [
    positionText(pane, { hunk: state.hunk, scroll, viewport }),
    branchShown ? 'worktree removed; showing the branch' : '',
  ];

  const text = parts.filter(part => part.length > 0).join('   ');

  return [{ spans: clipSpans([span(text, 'dim')], width) }];
}

/** What the Files tab decides before its layout is known. */
export interface FilesSelection {
  /** The view state resolved against the changed files. */
  readonly shown: ViewState;
  /** Every row of the list, before it is cut to the rows on screen. */
  readonly tree: readonly ChangeTreeRow[];
  /** Changed files before any filter. */
  readonly changeCount: number;
  readonly rows: FilesTabRows;
}

export function filesSelection(
  { changes, message }: FilesTabData,
  viewState: ViewState,
  columns: number
): FilesSelection {
  const files = changedFilesOf(changes);
  const tree = changeTreeRows(files, viewState);
  const shown = resolveCursor(resolveChange(viewState, files), tree);

  return {
    shown,
    tree,
    changeCount: files.length,
    rows: { inputOpen: shown.focus === 'input', statusRows: statusRowCount(message, filesDiffWidth(columns)) },
  };
}

export function filesFrame(
  data: FilesTabData,
  request: { tree: readonly ChangeTreeRow[]; diff: DiffPane; state: ViewState; scroll: number; layout: FilesLayout }
): FilesFrame {
  const { tree, diff, state, scroll, layout } = request;

  return {
    list: filesListLines(data.changes, state, { ...layout, tree }),
    listItems: changeTreeWindow(tree, cursorIndex(tree, state), layout.listRows).map(line => line.index),
    diff,
    status: filesStatusLines(data, {
      pane: diff,
      state,
      width: layout.diffWidth,
      scroll,
      viewport: layout.diffViewport,
    }),
  };
}
