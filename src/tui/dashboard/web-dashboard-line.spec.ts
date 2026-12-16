import { describe, expect, it } from 'vitest';

import { lineText } from '../text/styled-text.js';
import { webDashboardLine } from './web-dashboard-line.js';

const URL = 'http://127.0.0.1:52314/';

function linksOf(url: string | undefined, width: number): string[] {
  return webDashboardLine(url, width).spans.flatMap(piece => (piece.url === undefined ? [] : [piece.url]));
}

describe('webDashboardLine', () => {
  it('links the URL of a live server', () => {
    expect(lineText(webDashboardLine(URL, 80))).toBe(`Web dashboard: ${URL}`);
    expect(linksOf(URL, 80)).toEqual([URL]);
  });

  it('names the command that starts a server when none runs', () => {
    expect(lineText(webDashboardLine(undefined, 80))).toBe('Web dashboard: run fac web');
    expect(linksOf(undefined, 80)).toEqual([]);
  });

  it('cuts a long URL one column short of the width and keeps the full link', () => {
    const line = webDashboardLine(URL, 30);

    expect(lineText(line)).toHaveLength(29);
    expect(linksOf(URL, 30)).toEqual([URL]);
  });

  it('does not link a URL that could carry terminal sequences', () => {
    const unsafe = 'http://127.0.0.1/\u001B]0;x';

    expect(linksOf(unsafe, 80)).toEqual([]);
  });

  it.each([0, 1])('is empty in %i columns', width => {
    expect(lineText(webDashboardLine(URL, width))).toBe('');
  });
});
