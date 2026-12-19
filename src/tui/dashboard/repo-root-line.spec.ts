import { describe, expect, it } from 'vitest';

import { lineText } from '../text/styled-text.js';
import { repoRootLine } from './repo-root-line.js';

describe('repoRootLine', () => {
  it('shows the full path', () => {
    expect(lineText(repoRootLine('/srv/repos/myrepo', undefined, 80))).toBe('Repo: /srv/repos/myrepo');
  });

  it('shortens the home directory to ~', () => {
    const home = '/Users/ann';

    expect(lineText(repoRootLine('/Users/ann/src/myrepo', home, 80))).toBe('Repo: ~/src/myrepo');
    expect(lineText(repoRootLine('/Users/ann', home, 80))).toBe('Repo: ~');
    expect(lineText(repoRootLine('/Users/annex/x', home, 80))).toBe('Repo: /Users/annex/x');
  });

  it('clips to one column less than the width', () => {
    const text = lineText(repoRootLine('/srv/repos/a-very-long-repository-name', undefined, 20));

    expect(text).toHaveLength(19);
    expect(text.startsWith('Repo: ')).toBe(true);
  });

  it.each([0, 1])('is empty in %i columns', width => {
    expect(lineText(repoRootLine('/srv/repos/myrepo', undefined, width))).toBe('');
  });
});
