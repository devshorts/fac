import type { FeatureDeps, KeyFeature } from '../key-feature.js';

import { brainstormMessage } from '../../views/brainstorm-text.js';
import { requireSelected } from '../key-feature.js';
import { GENERAL_KEY_SCOPES } from '../key-scopes.js';

export type BrainstormAction = 'toggle-brainstorm';

/** A held task counts as on even before the engine records the mode on it. */
function toggleBrainstorm(deps: FeatureDeps<BrainstormAction>): void {
  const { task } = requireSelected(deps);
  const on = task.brainstorm === undefined && task.status !== 'brainstorming';
  deps.app.setBrainstorm(task.id, on);
  deps.controls.notify(brainstormMessage(task, on));
}

/** The key that holds the selected task for a talk with its agent, or ends the talk. */
export const BRAINSTORM_KEYS: KeyFeature<BrainstormAction, undefined> = {
  bindings: [
    {
      action: 'toggle-brainstorm',
      scopes: GENERAL_KEY_SCOPES,
      keys: ['H'],
      description: 'Brainstorm: hold the task and talk with its agent, or end the talk',
      helpSection: 'everywhere',
    },
  ],
  helpSections: [],
  changesTasks: { 'toggle-brainstorm': true },
  handlers: deps => ({
    'toggle-brainstorm': () => {
      toggleBrainstorm(deps);
    },
  }),
};
