import path from 'node:path';

import { span, type StyledLine } from '../text/styled-text.js';
import { clipSpans } from '../text/word-wrap.js';

/** `absolute` with a leading `home` replaced by `~`; unchanged when home is undefined or not a prefix. */
function homeShortened(absolute: string, home: string | undefined): string {
  if (home === undefined || home === '') {
    return absolute;
  }
  if (absolute === home) {
    return '~';
  }
  const prefix = home.endsWith(path.sep) ? home : home + path.sep;

  return absolute.startsWith(prefix) ? `~${path.sep}${absolute.slice(prefix.length)}` : absolute;
}

/** The repo fac runs on, so several fac instances can be told apart. The last column stays blank. */
export function repoRootLine(repoRoot: string, home: string | undefined, width: number): StyledLine {
  return { spans: clipSpans([span('Repo: ', 'dim'), span(homeShortened(repoRoot, home), 'code')], width - 1) };
}
