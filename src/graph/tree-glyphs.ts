/** Every glyph the `fac graph` trees draw, in the CLI text and the TUI tabs. */
export const TREE_GLYPHS = {
  branch: '\u251c\u2500\u2500 ',
  lastBranch: '\u2514\u2500\u2500 ',
  rail: '\u2502   ',
  blank: '    ',
  /** Ends in U+25BA, because some terminals draw the larger U+25B6 as a two-column emoji. */
  failArrow: '\u2500\u2500FAIL\u2500\u2500\u25ba',
} as const;
