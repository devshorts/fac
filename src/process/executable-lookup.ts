import fs from 'node:fs';
import path from 'node:path';

/** True when candidate is a regular file the current user may execute. */
export function isExecutableFile(candidate: string): boolean {
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** First `<dir>/<name>` that is an executable file, for each non-empty dir in pathEnv. */
export function findOnPath(name: string, pathEnv: string): string | undefined {
  const dirs = pathEnv.split(path.delimiter).filter((dir) => dir.length > 0);
  return dirs.map((dir) => path.join(dir, name)).find(isExecutableFile);
}
