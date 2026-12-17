import type { LayoutAskOutcome } from '../layout/agent/layout-agent.js';

import { issueText } from '../layout/layout-problem-text.js';

/** The keys a message names; undefined when unbound, and the message then leaves the key out. */
export interface OutcomeKeys {
  readonly undoKey: string | undefined;
  /** The key that opens the new-task form. */
  readonly newTaskKey: string | undefined;
}

export interface OutcomeStatus {
  readonly text: string;
  readonly error: boolean;
}

export function workingText(stopKey: string | undefined): string {
  return stopKey === undefined ? 'Changing the layout...' : `Changing the layout... ${stopKey} stops it.`;
}

/** The status row cuts a long text at its end, so the key comes before the agent's words. */
export function outcomeStatus(outcome: LayoutAskOutcome, { undoKey, newTaskKey }: OutcomeKeys): OutcomeStatus {
  switch (outcome.kind) {
    case 'changed':
      return { text: `Layout changed${keyNote(undoKey, 'undoes it')}: ${outcome.summary}`, error: false };
    case 'unchanged':
      return { text: 'The layout is already like that.', error: false };
    case 'declined': {
      const offer = outcome.taskTitle === undefined ? '' : keyNote(newTaskKey, 'files a task for it');

      return { text: `Layout unchanged${offer}: ${outcome.reason}`, error: false };
    }
    case 'rejected':
      return { text: ['Layout unchanged', ...outcome.issues.slice(0, 1).map(issueText)].join(': '), error: true };
  }
}

/** " (U undoes it)"; empty without a key. */
export function keyNote(key: string | undefined, effect: string): string {
  return key === undefined ? '' : ` (${key} ${effect})`;
}
