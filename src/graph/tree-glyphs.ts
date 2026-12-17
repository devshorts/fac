/** Every glyph of the `fac graph` trees and of the dashboard's task graph. */
export const TREE_GLYPHS = {
  branch: '\u251c\u2500\u2500 ',
  lastBranch: '\u2514\u2500\u2500 ',
  rail: '\u2502   ',
  blank: '    ',
  /** Ends in U+25BA, because some terminals draw the larger U+25B6 as a two-column emoji. */
  failArrow: '\u2500\u2500FAIL\u2500\u2500\u25ba',

  /** The branches of the task graph are three columns wide, so a long chain leaves room for the titles. */
  taskBranch: '\u251c\u2500 ',
  lastTaskBranch: '\u2514\u2500 ',
  taskRail: '\u2502  ',
  taskBlank: '   ',
  /** Stands for tree lines cut off at the left. */
  cut: '\u2026',

  running: '\u25cf',
  waiting: '\u25d0',
  queued: '\u25cb',
  done: '\u2713',
  stopped: '\u2717',

  expanded: '\u25be',
  collapsed: '\u25b8',
} as const;
