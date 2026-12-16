import type { Attention } from '../../views/task-attention.js';
import type { DashboardLayout } from '../screen-layout.js';
import type { ScrollWindow } from '../text/scroll-window.js';
import type { StyledLine } from '../text/styled-text.js';

import { type GatePanelLines, gatePanelLines, type OptionBlock } from '../gate-panel/gate-panel-lines.js';
import { gateIdentity, type GateTarget, type HighlightedOption } from '../gate-panel/gate-panel-state.js';
import { detailPaneLines, type DetailPaneRequest } from './detail-pane-lines.js';
import { type DetailPaneExtent, type DetailScroll, detailWindow } from './detail-scroll.js';

const NO_GATE_PANEL: GatePanelLines = { lines: [], blocks: [] };

export interface DetailPaneBuild extends Omit<DetailPaneRequest, 'gatePanel' | 'height' | 'width'> {
  /** The gate's highlighted option; undefined while the panel does not have the keys. */
  readonly highlight: HighlightedOption | undefined;
  /** The key that focuses the gate panel; undefined when it has the focus or no key is bound. */
  readonly gateFocusKey: string | undefined;
  readonly layout: Pick<DashboardLayout, 'detailRows' | 'detailWidth'>;
  readonly stored: DetailScroll | undefined;
}

/** The selected task's detail pane: what it draws, and the size its scroll is kept within. */
export interface DetailPane {
  readonly lines: readonly StyledLine[];
  /** The gate's options, by their lines in the pane; [] without a gate that asks questions. */
  readonly blocks: readonly OptionBlock[];
  readonly extent: DetailPaneExtent;
  readonly window: ScrollWindow;
}

/** The task's valid gate; undefined when it waits at none. */
export function gateTargetOf(taskId: string, attention: Attention): GateTarget | undefined {
  return attention.kind === 'gate' ? { taskId, gate: attention.gate } : undefined;
}

export function buildDetailPane({ highlight, gateFocusKey, layout, stored, ...request }: DetailPaneBuild): DetailPane {
  const { detailWidth: width, detailRows: rows } = layout;
  const taskId = request.view.task.id;
  const gate = gateTargetOf(taskId, request.attention)?.gate;

  const panel = gate === undefined ? NO_GATE_PANEL : gatePanelLines({ gate, highlight, focusKey: gateFocusKey, width });

  const { lines, promptIndex } = detailPaneLines({ ...request, gatePanel: panel.lines, width, height: rows });
  const extent = { ...gateIdentity({ taskId, gate }), lineCount: lines.length, promptIndex, rows };

  return { lines, blocks: panel.blocks, extent, window: detailWindow(stored, extent) };
}
