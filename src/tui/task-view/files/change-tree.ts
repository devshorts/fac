import type { ChangedFile } from '../../../git/change-set.js';
import type { ViewState } from '../task-view-state.js';

import { listWindow } from '../../screen-layout.js';
import { containsText } from '../../text-search.js';

/** One row of the changed-file tree. depth: 0 at the repository root. */
export type ChangeTreeRow =
  | {
      readonly kind: 'directory';
      readonly depth: number;
      /** The directory below its parent row, joined with its only child directories, e.g. `src/tui/`. */
      readonly label: string;
      /** From the repository root, ending in `/`. */
      readonly path: string;
      /** Files anywhere below that the search matches. */
      readonly fileCount: number;
      /** No rows below it show; false during a search. */
      readonly collapsed: boolean;
    }
  /** index: position in ChangeSet.files. */
  | { readonly kind: 'file'; readonly depth: number; readonly file: ChangedFile; readonly index: number };

export interface ChangeTreeLine {
  readonly row: ChangeTreeRow;
  /** Position in the rows passed to changeTreeWindow. */
  readonly index: number;
}

interface IndexedFile {
  readonly file: ChangedFile;
  readonly index: number;
}

interface DirectoryChild {
  /** Ends in `/` for a directory, so a deleted file `foo` stays apart from a new directory `foo/`. */
  readonly name: string;
  readonly files: IndexedFile[];
}

function isDirectory(child: DirectoryChild): boolean {
  return child.name.endsWith('/');
}

function childName(path: string, directory: string): string {
  const slash = path.indexOf('/', directory.length);

  return path.slice(directory.length, slash < 0 ? undefined : slash + 1);
}

/** The files and directories directly below `directory`, which is '' at the root and ends in `/` elsewhere. */
function childrenOf(directory: string, files: readonly IndexedFile[]): DirectoryChild[] {
  const children: DirectoryChild[] = [];

  for (const entry of files) {
    const name = childName(entry.file.path, directory);
    const last = children.at(-1);
    if (last?.name === name) {
      last.files.push(entry);
    } else {
      children.push({ name, files: [entry] });
    }
  }

  return children;
}

/** `directory` extended through each directory that is the only child of the one before it. */
function joinOnlyChildren(directory: string, files: readonly IndexedFile[]): string {
  const [first, ...others] = childrenOf(directory, files);
  if (first === undefined || others.length > 0 || !isDirectory(first)) {
    return directory;
  }

  return joinOnlyChildren(`${directory}${first.name}`, files);
}

interface Branch {
  readonly directory: string;
  readonly files: readonly IndexedFile[];
  readonly depth: number;
}

function rowsBelow({ directory, files, depth }: Branch, folded: ReadonlySet<string>): ChangeTreeRow[] {
  return childrenOf(directory, files).flatMap((child): ChangeTreeRow[] => {
    if (!isDirectory(child)) {
      return child.files.map(entry => ({ kind: 'file', depth, ...entry }));
    }
    const path = joinOnlyChildren(`${directory}${child.name}`, child.files);
    const collapsed = folded.has(path);
    const label = path.slice(directory.length);

    return [
      { kind: 'directory', depth, label, path, fileCount: child.files.length, collapsed },
      ...(collapsed ? [] : rowsBelow({ directory: path, files: child.files, depth: depth + 1 }, folded)),
    ];
  });
}

/**
 * The files the search matches in order under their directories, without the rows below a collapsed one. A search shows
 * every match, so nothing is collapsed then. `files` is sorted by path, so one directory's files are adjacent.
 */
export function changeTreeRows(
  files: readonly ChangedFile[],
  { changeSearch, collapsed }: Pick<ViewState, 'changeSearch' | 'collapsed'>
): ChangeTreeRow[] {
  const matching = files
    .map((file, index) => ({ file, index }))
    .filter(({ file }) => containsText([file.path], changeSearch));

  return rowsBelow({ directory: '', files: matching, depth: 0 }, changeSearch === '' ? collapsed : new Set());
}

/** The rows that fit in `height` lines, scrolled so the row at `cursor` stays in view. */
export function changeTreeWindow(
  rows: readonly ChangeTreeRow[],
  cursor: number | undefined,
  height: number
): ChangeTreeLine[] {
  const lines = rows.map((row, index) => ({ row, index }));

  return listWindow(lines, line => line.index === cursor, height);
}

/** The row of `folder`, of the one a reload joined it into, or of the nearest one above it; -1 when all are gone. */
function folderIndex(rows: readonly ChangeTreeRow[], folder: string): number {
  const joined = rows.findIndex(row => row.kind === 'directory' && row.path.startsWith(folder));

  return joined < 0 ? rows.findLastIndex(row => row.kind === 'directory' && folder.startsWith(row.path)) : joined;
}

/** The row of the selected file, of the collapsed folder that hides it, or of the first file. */
function fileIndex(
  rows: readonly ChangeTreeRow[],
  { change, changePath = '' }: Pick<ViewState, 'change' | 'changePath'>
): number {
  const candidates = [
    rows.findIndex(row => row.kind === 'file' && row.index === change),
    rows.findLastIndex(row => row.kind === 'directory' && row.collapsed && changePath.startsWith(row.path)),
    rows.findIndex(row => row.kind === 'file'),
  ];

  return candidates.find(index => index >= 0) ?? 0;
}

/** The row under the cursor; undefined only when there are no rows. */
export function cursorIndex(
  rows: readonly ChangeTreeRow[],
  state: Pick<ViewState, 'change' | 'changeFolder' | 'changePath'>
): number | undefined {
  if (rows.length === 0) {
    return undefined;
  }
  const folder = state.changeFolder === undefined ? -1 : folderIndex(rows, state.changeFolder);

  return folder < 0 ? fileIndex(rows, state) : folder;
}
