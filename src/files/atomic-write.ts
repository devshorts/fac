import fs from 'node:fs';
import path from 'node:path';

import type { RuntimeEnv } from '../env/runtime-env.js';

/** Writes a temp file beside `file` and renames it into place; creates the directory. Keeps the permissions of an existing file, and a symlink to one. */
export function writeFileAtomically(file: string, content: string, env: Pick<RuntimeEnv, 'uuid'>): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
  const mode = fs.statSync(target, { throwIfNoEntry: false })?.mode;
  const temp = `${target}.${env.uuid()}.tmp`;

  try {
    fs.writeFileSync(temp, content, { mode });
    if (mode !== undefined) {
      // The umask may have cleared bits of the mode above.
      fs.chmodSync(temp, mode);
    }
    fs.renameSync(temp, target);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}
