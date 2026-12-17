import { type GateIdentity, sameGate } from '../gate-panel/gate-panel-state.js';
import { scrolledBy, type ScrollWindow, scrollWindow } from '../text/scroll-window.js';

/** Where the pane is scrolled to. It counts only while the pane shows the same task and gate. */
export interface DetailScroll extends GateIdentity {
  /** The first visible line, or 'prompt': the smallest scroll that shows all of the prompt. */
  readonly position: number | 'prompt';
}

export interface DetailPaneExtent extends GateIdentity {
  readonly lineCount: number;
  /** Index of the prompt's last row. */
  readonly promptIndex: number | undefined;
  /** Rows of the pane, the sign row included. */
  readonly rows: number;
}

/** The stored scroll of the pane placed at `position`. */
export function detailScrollAt({ taskId, gateKey }: GateIdentity, position: DetailScroll['position']): DetailScroll {
  return { taskId, gateKey, position };
}

function promptScroll(pane: DetailPaneExtent): number {
  if (pane.promptIndex === undefined) {
    return 0;
  }
  const { viewport } = scrollWindow({ ...pane, scroll: 0 });

  return pane.promptIndex - viewport + 1;
}

function firstLine(stored: DetailScroll | undefined, pane: DetailPaneExtent): number {
  if (stored === undefined || !sameGate(stored, pane)) {
    return 0;
  }

  return stored.position === 'prompt' ? promptScroll(pane) : stored.position;
}

/** The top of the pane when nothing is stored, the key differs, or 'prompt' finds no prompt. */
export function detailWindow(stored: DetailScroll | undefined, pane: DetailPaneExtent): ScrollWindow {
  return scrollWindow({ lineCount: pane.lineCount, rows: pane.rows, scroll: firstLine(stored, pane) });
}

/** The stored scroll after the wheel moves it `delta` lines from where it is now, clamped. */
export function scrollDetailBy(stored: DetailScroll | undefined, pane: DetailPaneExtent, delta: number): DetailScroll {
  return detailScrollAt(pane, scrolledBy(detailWindow(stored, pane), delta));
}
