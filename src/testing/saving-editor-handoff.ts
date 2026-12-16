import fs from 'node:fs';

import type { TerminalHandoff } from '../tui/editor-launch.js';

/** Stands in for $EDITOR: records each run and saves fixed text into the file being edited. */
export class SavingEditorHandoff implements TerminalHandoff {
  readonly runs: (readonly string[])[] = [];

  constructor(private readonly saved: string) {}

  run(argv: readonly string[]): Promise<number> {
    this.runs.push(argv);
    const file = argv.at(-1);
    if (file === undefined) {
      throw new Error('The editor was launched without a file.');
    }
    fs.writeFileSync(file, this.saved);

    return Promise.resolve(0);
  }
}
