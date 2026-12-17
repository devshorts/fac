import fs from 'node:fs';
import path from 'node:path';

import { boardFile, KEBAB_CASE } from '../tasks/gate-questions.js';

/** A board is written by a model, so its page runs no script and loads nothing from the network. */
export const BOARD_CONTENT_SECURITY_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox";

/** undefined for a bad name, a missing file, or a real path outside the task's design/ folder. */
export function readBoard(taskDir: string, name: string): string | undefined {
  if (!KEBAB_CASE.test(name)) {
    return undefined;
  }
  const relative = boardFile(name);
  const file = path.join(taskDir, relative);
  if (!fs.existsSync(file)) {
    return undefined;
  }

  const real = fs.realpathSync(file);
  const designDir = path.join(fs.realpathSync(taskDir), path.dirname(relative));

  return path.dirname(real) === designDir ? fs.readFileSync(real, 'utf8') : undefined;
}
