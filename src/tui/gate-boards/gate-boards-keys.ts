import type { BoardLink } from '../../views/gate-boards.js';
import type { FeatureDeps, KeyFeature } from '../key-feature.js';

import { requireSelected } from '../key-feature.js';
import { GENERAL_KEY_SCOPES } from '../key-scopes.js';

export type GateBoardsAction = 'open-boards';

export interface GateBoardsControl {
  /** [] when the selected task has no boards at its gate. */
  readonly links: readonly BoardLink[];
  /** The board of the highlighted option; set only while the gate panel has the keys. */
  readonly highlightedBoard: string | undefined;
  readonly open: (url: string) => void;
}

function openBoards(deps: FeatureDeps<GateBoardsAction>, { links, highlightedBoard, open }: GateBoardsControl): void {
  const { task } = requireSelected(deps);
  const highlighted = links.find(link => link.kind === 'board' && link.name === highlightedBoard);
  const link = highlighted ?? links[0];
  if (link === undefined) {
    deps.controls.notify(`${task.id} has no boards at a gate.`);

    return;
  }
  open(link.url);
  deps.controls.notify(`Opened ${link.kind === 'canvas' ? 'the design canvas' : link.name}.`);
}

/** The key that opens the design boards a gate is about: the canvas, the highlighted option's board or the first one. */
export const GATE_BOARDS_KEYS: KeyFeature<GateBoardsAction, GateBoardsControl> = {
  bindings: [
    {
      action: 'open-boards',
      scopes: GENERAL_KEY_SCOPES,
      keys: ['w'],
      description: 'Open the design boards of the gate in the browser',
      footer: { label: 'boards', scopes: ['gate', 'gate-tab'] },
      helpSection: 'everywhere',
    },
  ],
  helpSections: [],
  changesTasks: { 'open-boards': false },
  handlers: (deps, control) => ({
    'open-boards': () => {
      openBoards(deps, control);
    },
  }),
};
