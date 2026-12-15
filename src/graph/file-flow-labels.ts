import type { FileFinding } from './file-flow.js';

/** The short note a tree line carries after `<- `. */
export function findingLabel(finding: FileFinding): string {
  switch (finding.kind) {
    case 'read-before-write':
      return `read-before-write: no stage writes ${finding.file}`;
    case 'unread':
      return 'unread';
    case 'loop-back':
      return `loop-back: ${finding.file} -> ${finding.reader}`;
  }
}

/** One self-contained line, for `fac graph --files --check` on stderr. */
export function findingSummary(finding: FileFinding): string {
  switch (finding.kind) {
    case 'read-before-write':
      return `read-before-write: ${finding.reader} reads ${finding.file}, written by no stage`;
    case 'unread':
      return `unread: ${finding.file} (written by ${finding.writers.join(', ')})`;
    case 'loop-back':
      return `loop-back: ${finding.reader} reads ${finding.file}, written later by ${finding.from}`;
  }
}
