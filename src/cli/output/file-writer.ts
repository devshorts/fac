import fs from 'node:fs';
import path from 'node:path';

import { FactoryError } from '../../engine/errors.js';

/** Writes `content` to `file` resolved against `cwd`, creating parent directories; returns the absolute path. */
export function writeFileUnder(cwd: string, file: string, content: string): string {
  const absolute = path.resolve(cwd, file);
  try {
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, content, 'utf8');
  } catch (error) {
    throw new FactoryError(`Could not write ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }

  return absolute;
}
