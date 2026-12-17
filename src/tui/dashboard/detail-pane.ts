import type { BoardLink } from '../../views/gate-boards.js';
import type { Attention } from '../../views/task-attention.js';
import type { ScrollWindow } from '../text/scroll-window.js';
import type { StyledLine } from '../text/styled-text.js';
import type { DashboardLayout } from './dashboard-layout.js';

import { type GatePanelLines, gatePanelLines, type OptionBlock } from '../gate-panel/gate-panel-lines.js';
import {
  gateIdentity,
  type GatePanelFocus,
  type GatePanelState,
  type GateTarget,
} from '../gate-panel/gate-panel-state.js';
import { detailPaneLines, type DetailPaneRequest } from './detail-pane-lines.js';
import { type DetailPaneExtent, type DetailScroll, detailWindow } from './detail-scroll.js';

const NO_GATE_PANEL: GatePanelLines = { lines: [], blocks: [] };

export interface DetailPaneBuild extends Omit<DetailPaneRequest, 'gatePanel' | 'height' | 'width'> {
  /** The highlight, picks and text of the pane's own valid gate. */
  readonly gateState: (target: GateTarget) => GatePanelState;
  readonly gateFocus: GatePanelFocus;
  readonly boardLinks: (target: GateTarget) => readonly BoardLink[];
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

export function buildDetailPane({
  gateState,
  gateFocus,
  boardLinks,
  layout,
  stored,
  ...request
}: DetailPaneBuild): DetailPane {
  const { detailWidth: width, detailRows: rows } = layout;
  const taskId = request.view.task.id;
  const { attention } = request;
  const target = gateTargetOf(taskId, attention);

  const panel =
    target === undefined || attention.kind !== 'gate'
      ? NO_GATE_PANEL
      : gatePanelLines({
          gate: target.gate,
          note: attention.note,
          boards: boardLinks(target),
          state: gateState(target),
          focus: gateFocus,
          width,
        });

  const { lines, promptIndex } = detailPaneLines({ ...request, gatePanel: panel.lines, width, height: rows });
  const extent = { ...gateIdentity({ taskId, gate: target?.gate }), lineCount: lines.length, promptIndex, rows };

  return { lines, blocks: panel.blocks, extent, window: detailWindow(stored, extent) };
}
