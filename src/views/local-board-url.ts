import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { boardFile } from '../tasks/gate-questions.js';
import { boardPath } from './gate-boards.js';

/** The board on the live `fac web` server, or its file:// URL when `webUrl` is undefined. */
export function localBoardUrl(
  board: { taskId: string; taskDir: string; name: string },
  webUrl: string | undefined
): string {
  const { taskId, taskDir, name } = board;

  return webUrl === undefined
    ? pathToFileURL(path.join(taskDir, boardFile(name))).href
    : new URL(boardPath(taskId, name), webUrl).href;
}
