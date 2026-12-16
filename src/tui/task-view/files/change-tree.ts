import type { ChangedFile } from '../../../git/change-set.js';

import { listWindowStart } from '../../screen-layout.js';

/** One row of the changed-file tree. depth: 0 at the repository root. */
export type ChangeTreeRow =
  /** label: the directory below its parent row, joined with its only child directories, e.g. `src/tui/`. */
  | { readonly kind: 'directory'; readonly depth: number; readonly label: string }
  /** index: position in ChangeSet.files. */
  | { readonly kind: 'file'; readonly depth: number; readonly file: ChangedFile; readonly index: number };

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

function rowsBelow(directory: string, files: readonly IndexedFile[], depth: number): ChangeTreeRow[] {
  return childrenOf(directory, files).flatMap((child): ChangeTreeRow[] => {
    if (!isDirectory(child)) {
      return child.files.map(entry => ({ kind: 'file', depth, ...entry }));
    }
    const joined = joinOnlyChildren(`${directory}${child.name}`, child.files);

    return [
      { kind: 'directory', depth, label: joined.slice(directory.length) },
      ...rowsBelow(joined, child.files, depth + 1),
    ];
  });
}

/** Every file in order under its directories. `files` is sorted by path, so one directory's files are adjacent. */
export function changeTreeRows(files: readonly ChangedFile[]): ChangeTreeRow[] {
  const indexed = files.map((file, index) => ({ file, index }));

  return rowsBelow('', indexed, 0);
}

/** The rows that fit in `height` lines, scrolled so the file at index `selected` stays in view. */
export function changeTreeWindow(files: readonly ChangedFile[], selected: number, height: number): ChangeTreeRow[] {
  const rows = changeTreeRows(files);

  const selectedLine = Math.max(
    rows.findIndex(row => row.kind === 'file' && row.index === selected),
    0
  );

  const start = listWindowStart(selectedLine, rows.length, height);

  return rows.slice(start, start + Math.max(height, 0));
}
