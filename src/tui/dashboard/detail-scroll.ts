import { type ScrollWindow, scrollWindow } from '../text/scroll-window.js';

/** What the pane shows. A stored scroll counts only while both fields match. */
export interface DetailPaneKey {
  readonly taskId: string;
  /** gateKey of the task's valid gate; undefined without one. */
  readonly gateKey: string | undefined;
}

export interface DetailScroll extends DetailPaneKey {
  /** The first visible line, or 'prompt': the smallest scroll that shows the prompt's line. */
  readonly position: number | 'prompt';
}

export interface DetailPaneExtent extends DetailPaneKey {
  readonly lineCount: number;
  readonly promptIndex: number | undefined;
  /** Rows of the pane, the sign row included. */
  readonly rows: number;
}

/** The stored scroll of the pane placed at `position`. */
export function detailScrollAt({ taskId, gateKey }: DetailPaneKey, position: DetailScroll['position']): DetailScroll {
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
  if (stored?.taskId !== pane.taskId || stored.gateKey !== pane.gateKey) {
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
  const scroll = detailWindow(stored, pane).scroll + delta;

  return detailScrollAt(pane, scrollWindow({ lineCount: pane.lineCount, rows: pane.rows, scroll }).scroll);
}
