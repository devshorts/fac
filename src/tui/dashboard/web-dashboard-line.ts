import { safeLinkUrl } from '../terminal/terminal-hyperlink.js';
import { span, type Span, type StyledLine } from '../text/styled-text.js';
import { clipSpans } from '../text/word-wrap.js';

function valueSpans(url: string | undefined): Span[] {
  return url === undefined
    ? [span('run ', 'dim'), span('fac web', 'code')]
    : [span(url, 'code', { url: safeLinkUrl(url) })];
}

/**
 * Where the web dashboard is: the URL of the live dashboard server (`fac web` or a TUI), or the command that starts one. The last column
 * stays blank, because a terminal joins a link that ends there to the text on the next row.
 */
export function webDashboardLine(url: string | undefined, width: number): StyledLine {
  return { spans: clipSpans([span('Web dashboard: ', 'dim'), ...valueSpans(url)], width - 1) };
}
