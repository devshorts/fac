import path from 'node:path';

import type { LayoutProblem } from './layout-source.js';
import type { LayoutIssue } from './layout-validation.js';

/** One line for the status row, which cuts it at the terminal's width: the first issue, which can be long, comes last. */
export function layoutProblemLine(problem: LayoutProblem): string {
  const [first] = problem.issues;
  const reason = first === undefined ? '' : ` First problem: ${issueText(first)}`;

  return `Invalid layout in ${path.basename(problem.file)}; showing ${shownLayout(problem)}. Run fac layout show.${reason}`;
}

/** One problem, after its path when it has one. */
export function issueText({ path: where, message }: LayoutIssue): string {
  return where === '' ? message : `${where}: ${message}`;
}

/** The layout shown instead of the invalid one, with its article. */
export function shownLayout({ shown }: LayoutProblem): string {
  return shown === 'default' ? 'the default layout' : 'the last valid layout';
}
