import type { FeatureDeps, KeyFeature } from '../key-feature.js';
import type { LayoutStore } from '../layout/layout-store.js';

import { FactoryError } from '../../engine/errors.js';
import { GENERAL_KEY_SCOPES } from '../key-scopes.js';
import { keyNote } from './layout-request-text.js';

export type LayoutRequestAction = 'ask-layout' | 'reset-layout' | 'undo-layout';

export interface LayoutKeysControl {
  /** A request is running. */
  readonly working: boolean;
  readonly openInput: () => void;
  readonly stop: () => void;
  readonly layouts: Pick<LayoutStore, 'reset' | 'undo'>;
  /** Shows the saved layout at once. */
  readonly refresh: () => void;
}

type Deps = FeatureDeps<LayoutRequestAction>;

function undoLayout(deps: Deps, { layouts, refresh }: LayoutKeysControl): void {
  if (layouts.undo() === 'nothing-to-undo') {
    const resetKey = deps.firstKey('reset-layout');
    const hint = resetKey === undefined ? '' : ` ${resetKey} restores the default.`;

    throw new FactoryError(`No earlier layout.${hint}`);
  }
  refresh();
  deps.controls.notify('Restored the layout before.');
}

function resetLayout(deps: Deps, { layouts, refresh }: LayoutKeysControl): void {
  const { changed } = layouts.reset();
  refresh();

  deps.controls.notify(
    changed
      ? `Restored the default layout${keyNote(deps.firstKey('undo-layout'), 'takes it back')}.`
      : 'The layout is already the default.'
  );
}

/** The keys that ask an agent for another layout, undo the last change and restore the default. */
export const LAYOUT_REQUEST_KEYS: KeyFeature<LayoutRequestAction, LayoutKeysControl> = {
  bindings: [
    {
      action: 'ask-layout',
      scopes: GENERAL_KEY_SCOPES,
      keys: ['E'],
      description: 'Ask an agent to change the layout; while it works, stop it',
      helpSection: 'everywhere',
    },
    {
      action: 'undo-layout',
      scopes: GENERAL_KEY_SCOPES,
      keys: ['U'],
      description: 'Undo the last layout change or reset',
      helpSection: 'everywhere',
    },
    {
      action: 'reset-layout',
      scopes: GENERAL_KEY_SCOPES,
      keys: ['0'],
      description: 'Restore the default layout and divider',
      helpSection: 'everywhere',
    },
  ],
  helpSections: [],
  changesTasks: {
    'ask-layout': false,
    'undo-layout': false,
    'reset-layout': false,
  },
  handlers: (deps, control) => ({
    'ask-layout': () => {
      if (control.working) {
        control.stop();
      } else {
        control.openInput();
      }
    },
    'undo-layout': () => {
      undoLayout(deps, control);
    },
    'reset-layout': () => {
      resetLayout(deps, control);
    },
  }),
};
