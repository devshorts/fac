import type { GateQuestions } from '../tasks/gate-questions.js';

import { buildGatePane, type DetailPane, type GatePaneBuild } from '../tui/dashboard/detail-pane.js';
import { initialGatePanel } from '../tui/gate-panel/gate-panel-state.js';
import { EMPTY_EDITOR } from '../tui/line-editor.js';
import { atGate } from './gate-screen.js';

/** What the pane of T-001 at `gate` is built from, with nothing picked and the keys elsewhere. */
export function gatePaneBuild(gate: GateQuestions, overrides: Partial<GatePaneBuild> = {}): GatePaneBuild {
  return {
    view: atGate('T-001', gate),
    attention: { kind: 'gate', stage: gate.stage, gate },
    gateState: target => initialGatePanel(target.gate),
    gateFocus: 'none',
    boardLinks: () => [],
    prompt: { draft: EMPTY_EDITOR, focused: false, focusKey: undefined },
    layout: { detailWidth: 80, detailRows: 10 },
    stored: undefined,
    ...overrides,
  };
}

/** A frame's gatePane for T-001 at `gate`. */
export function gatePaneOf(gate: GateQuestions): (layout: GatePaneBuild['layout']) => DetailPane {
  return layout => buildGatePane(gatePaneBuild(gate, { layout }));
}
