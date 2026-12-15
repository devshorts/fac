import type { SuspendTerminal } from 'ink';

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { MouseModeControl } from './terminal/terminal-mouse-mode.js';

/** Hands the terminal to a child process and takes it back afterwards. */
export interface TerminalHandoff {
  /** Runs argv attached to the terminal; resolves with its exit code. */
  run(argv: readonly string[], cwd: string): Promise<number>;
}

/**
 * Ink's suspendTerminal tears down the frame, turns raw mode off and restores both (with a full redraw)
 * once the callback returns, so the child sees a normal cooked terminal. Mouse reporting is off while the
 * child runs, so its clicks and wheel never arrive as escape codes.
 */
export function suspendingHandoff(suspendTerminal: SuspendTerminal, mouse: MouseModeControl): TerminalHandoff {
  return {
    async run(argv, cwd) {
      const [command, ...args] = argv;
      if (command === undefined) {
        throw new Error('Nothing to run.');
      }
      const mouseWasOn = mouse.enabled;
      let exitCode = 1;
      mouse.setEnabled(false);
      try {
        await suspendTerminal(() => {
          const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
          if (result.error !== undefined) {
            throw new Error(`Could not start ${command}: ${result.error.message}`);
          }
          exitCode = result.status ?? 1;
        });
      } finally {
        mouse.setEnabled(mouseWasOn);
      }

      return exitCode;
    },
  };
}

export interface EditorLauncher {
  readonly handoff: TerminalHandoff;
  /** $VISUAL/$EDITOR value; may include arguments, e.g. "code -w". */
  readonly editor: string;
}

/** Opens file in the editor; the editor string goes through sh so "code -w" style values work. */
export async function editFile(launcher: EditorLauncher, file: string): Promise<void> {
  const exitCode = await launcher.handoff.run(
    ['sh', '-c', `${launcher.editor} "$1"`, 'fac-editor', file],
    path.dirname(file)
  );

  if (exitCode !== 0) {
    throw new Error(`Editor exited with code ${exitCode}.`);
  }
}

/** Edits initial text in a temp file and returns what the user saved. */
export async function editText(launcher: EditorLauncher, initial: string): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-'));
  const file = path.join(dir, 'draft.md');
  try {
    fs.writeFileSync(file, initial);
    await editFile(launcher, file);

    return fs.readFileSync(file, 'utf8');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
