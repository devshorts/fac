import parseGitDiff, { type AnyChunk, type AnyFileChange, type AnyLineChange } from 'parse-git-diff';

export type DiffFileStatus = 'added' | 'deleted' | 'modified' | 'renamed';
export type DiffLineKind = 'add' | 'context' | 'del';

export interface DiffLine {
  readonly kind: DiffLineKind;
  /** Without the +, - or space marker. */
  readonly text: string;
  /** 1-based; undefined for an added line. */
  readonly oldLine: number | undefined;
  /** 1-based; undefined for a removed line. */
  readonly newLine: number | undefined;
}

export interface DiffHunk {
  /** The @@ line as git printed it. */
  readonly header: string;
  readonly oldStart: number;
  readonly oldLines: number;
  readonly newStart: number;
  readonly newLines: number;
  readonly lines: readonly DiffLine[];
}

export interface DiffFile {
  /** The new path; the old path of a deleted file. */
  readonly path: string;
  /** Set only when status is 'renamed'. */
  readonly oldPath: string | undefined;
  readonly status: DiffFileStatus;
  readonly binary: boolean;
  /** 0 for a binary file, as are deletions. */
  readonly additions: number;
  readonly deletions: number;
  readonly hunks: readonly DiffHunk[];
}

const FILE_START = 'diff --git ';

type TextChunk = Extract<AnyChunk, { type: 'Chunk' }>;

/**
 * Parses `git diff` output written with a/ and b/ prefixes. Each file's section is parsed alone, because
 * parse-git-diff stops at the first section it cannot read and would drop every file after it. Each path appears once.
 */
export function parseUnifiedDiff(text: string): DiffFile[] {
  const files = fileSections(text).flatMap(section => {
    const [file] = parseGitDiff(section).files;

    return file === undefined ? [] : [toDiffFile(file, section)];
  });

  return joinTypeChanges(files);
}

/** git prints a file whose type changed, such as one replaced by a symlink, as a deletion and then an addition. */
function joinTypeChanges(files: readonly DiffFile[]): DiffFile[] {
  return files.flatMap((file, index) => {
    if (files[index - 1]?.path === file.path) {
      return [];
    }
    const next = files[index + 1];

    return next?.path === file.path ? [typeChange(file, next)] : [file];
  });
}

function typeChange(removed: DiffFile, added: DiffFile): DiffFile {
  const identity = { path: added.path, oldPath: undefined, status: 'modified' } as const;
  if (removed.binary || added.binary) {
    return { ...identity, binary: true, additions: 0, deletions: 0, hunks: [] };
  }

  return {
    ...identity,
    binary: false,
    additions: added.additions,
    deletions: removed.deletions,
    hunks: [...removed.hunks, ...added.hunks],
  };
}

/** Only a section's first line starts with `diff --git`: every line inside a hunk starts with a marker. */
function fileSections(text: string): string[] {
  return text.split(/(?<=\n)(?=diff --git )/).filter(section => section.startsWith(FILE_START));
}

function toDiffFile(file: AnyFileChange, section: string): DiffFile {
  const binary = file.chunks.some(chunk => chunk.type === 'BinaryFilesChunk');
  const hunks = file.chunks.filter((chunk): chunk is TextChunk => chunk.type === 'Chunk').map(toHunk);
  const lines = hunks.flatMap(hunk => hunk.lines);

  return {
    ...identityOf(file, section),
    binary,
    additions: lines.filter(line => line.kind === 'add').length,
    deletions: lines.filter(line => line.kind === 'del').length,
    hunks,
  };
}

function identityOf(file: AnyFileChange, section: string): Pick<DiffFile, 'oldPath' | 'path' | 'status'> {
  switch (file.type) {
    case 'RenamedFile':
      return { status: 'renamed', path: unquoted(file.pathAfter), oldPath: unquoted(file.pathBefore) };
    case 'CopiedFile':
      return { status: 'added', path: unquoted(file.pathAfter), oldPath: undefined };
    case 'AddedFile':
      return { status: 'added', path: pathOf(file, section), oldPath: undefined };
    case 'DeletedFile':
      return { status: 'deleted', path: pathOf(file, section), oldPath: undefined };
    case 'ChangedFile':
      return { status: 'modified', path: pathOf(file, section), oldPath: undefined };
  }
}

/**
 * The path of a file that kept its name. parse-git-diff strips the a/ or b/ prefix of an unquoted name only, and
 * leaves the tab git writes after a name with spaces.
 */
function pathOf(file: { readonly path: string; readonly chunks: readonly AnyChunk[] }, section: string): string {
  if (file.chunks.length === 0) {
    return headerPath(section);
  }
  const name = file.path.replace(/\t$/, '');

  return name.startsWith('"') ? withoutPrefix(unquoted(name)) : name;
}

/**
 * An empty file or a mode change names its path only in `diff --git a/<path> b/<path>`, which parse-git-diff splits at
 * the last space. Both halves are equally long, so the middle space separates them.
 */
function headerPath(section: string): string {
  const [firstLine = ''] = section.split('\n', 1);
  const names = firstLine.slice(FILE_START.length);

  return withoutPrefix(unquoted(names.slice((names.length + 1) / 2)));
}

function withoutPrefix(name: string): string {
  return name.replace(/^[ab]\//, '');
}

const ESCAPED: Readonly<Record<string, string>> = { a: '\u0007', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r' };

/** Undoes git's C-style quoting of names with control characters, quotes or backslashes. */
function unquoted(name: string): string {
  if (!name.startsWith('"')) {
    return name;
  }

  return name
    .slice(1, -1)
    .replace(/\\([0-7]{3}|.)/g, (_match, code: string) =>
      code.length === 3 ? String.fromCharCode(Number.parseInt(code, 8)) : (ESCAPED[code] ?? code)
    );
}

/** git omits the count of a one-line range. */
function rangeText(range: TextChunk['fromFileRange']): string {
  return range.lines === 1 ? String(range.start) : `${range.start},${range.lines}`;
}

function headerOf(chunk: TextChunk): string {
  const ranges = `@@ -${rangeText(chunk.fromFileRange)} +${rangeText(chunk.toFileRange)} @@`;

  return chunk.context === undefined ? ranges : `${ranges} ${chunk.context}`;
}

function toHunk(chunk: TextChunk): DiffHunk {
  return {
    header: headerOf(chunk),
    oldStart: chunk.fromFileRange.start,
    oldLines: chunk.fromFileRange.lines,
    newStart: chunk.toFileRange.start,
    newLines: chunk.toFileRange.lines,
    lines: chunk.changes.flatMap(toLine),
  };
}

/** A message line ("No newline at end of file") belongs to no side and is dropped. */
function toLine(change: AnyLineChange): DiffLine[] {
  switch (change.type) {
    case 'AddedLine':
      return [{ kind: 'add', text: change.content, oldLine: undefined, newLine: change.lineAfter }];
    case 'DeletedLine':
      return [{ kind: 'del', text: change.content, oldLine: change.lineBefore, newLine: undefined }];
    case 'UnchangedLine':
      return [{ kind: 'context', text: change.content, oldLine: change.lineBefore, newLine: change.lineAfter }];
    case 'MessageLine':
      return [];
  }
}
