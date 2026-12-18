import fs from 'node:fs';

/** '' when the file is missing or unreadable. */
export function readTextOrEmpty(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}
