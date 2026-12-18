import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { SplitDirection, UiLayout } from '../layout/layout-schema.js';
import type { DividerBox } from '../layout/screen-boxes.js';
import type { UiPreferencesStore } from '../ui-preferences.js';

import { errorMessage } from '../../engine/errors.js';
import { dashboardRatio, saveDashboardRatio, withDashboardRatio, withSavedRatio } from '../layout/dashboard-ratio.js';
import {
  ratioForFirst,
  SPLIT_STEP_COLUMNS,
  SPLIT_STEP_ROWS,
  type SplitRatio,
  type TerminalSize,
} from '../screen-layout.js';
import { type DashboardLayout, dashboardLayout } from './dashboard-layout.js';

interface Point {
  readonly x: number;
  readonly y: number;
}

export interface DashboardLayoutControl {
  readonly layout: DashboardLayout;
  /** Committed state, for rendering the grabbed divider. */
  readonly dragging: boolean;
  /** Reads the grab as of the latest report, including one earlier in the same stdin chunk. */
  readonly isGrabbed: () => boolean;
  readonly grab: (at: Point) => void;
  /** Moves a grabbed divider to the pointer; does nothing when nothing is grabbed. */
  readonly moveTo: (at: Point) => void;
  readonly drop: () => void;
  /** Moves the divider one step left or up (-1), or right or down (1). */
  readonly nudge: (direction: -1 | 1) => void;
  /** Returns to the ratio of the tree, or the built-in default when it has none. */
  readonly reset: () => void;
}

/** A grabbed divider: the first child's size is the pointer's cell plus `offset`. */
interface DividerGrab {
  /** The tree it was grabbed on; a grab on a replaced tree does not count. */
  readonly source: UiLayout;
  readonly offset: number;
}

const STEP_CELLS: Readonly<Record<SplitDirection, number>> = { row: SPLIT_STEP_COLUMNS, column: SPLIT_STEP_ROWS };

/** The pointer's cell along the axis the divider moves on. */
function cellAlong({ direction }: DividerBox, { x, y }: Point): number {
  return direction === 'row' ? x : y;
}

/** Saves the ratio from committed state: every report in one stdin chunk sees the same closure, so a release read
 * with the last moves would otherwise save the ratio from before them. */
function useSavedDashboardRatio({
  moved,
  source,
  initial,
  dragging,
  preferences,
  onError,
}: {
  readonly moved: UiLayout | undefined;
  /** The tree without the saved ratio. */
  readonly source: UiLayout;
  readonly initial: UiLayout;
  readonly dragging: boolean;
  readonly preferences: UiPreferencesStore;
  readonly onError: (message: string) => void;
}): void {
  const saved = useRef<UiLayout | undefined>(undefined);

  useEffect(() => {
    if (dragging || moved === undefined || moved === initial || moved === saved.current) {
      return;
    }
    try {
      saveDashboardRatio(moved, source, preferences);
      saved.current = moved;
    } catch (error) {
      onError(errorMessage(error));
    }
  }, [preferences, dragging, moved, source, initial, onError]);
}

/** The divider grab, held in a ref because a press and the motion after it can arrive in one stdin chunk. */
function useDividerGrab(source: UiLayout) {
  const grabbed = useRef<DividerGrab | undefined>(undefined);

  useEffect(() => {
    grabbed.current = undefined;
  }, [source]);

  return {
    current: () => (grabbed.current?.source === source ? grabbed.current : undefined),
    hold: (offset: number) => {
      grabbed.current = { source, offset };
    },
    release: () => {
      grabbed.current = undefined;
    },
  };
}

/** The tree the dashboard is drawn from: the saved ratio, then every move since, until the source tree is replaced. */
function useDashboardTree({
  source,
  preferences,
  onError,
}: {
  readonly source: UiLayout;
  readonly preferences: UiPreferencesStore;
  readonly onError: (message: string) => void;
}) {
  const [knownSource, setKnownSource] = useState(source);
  const [moved, setMoved] = useState<UiLayout | undefined>();
  const [dragging, setDragging] = useState(false);

  if (source !== knownSource) {
    setKnownSource(source);
    setMoved(undefined);
    setDragging(false);
  }

  const initial = useMemo(() => withSavedRatio(source, preferences), [source, preferences]);
  const tree = moved ?? initial;

  useSavedDashboardRatio({ moved, source, initial, dragging, preferences, onError });

  return {
    tree,
    dragging,
    setDragging,
    setRatio: (ratio: SplitRatio) => {
      setMoved(withDashboardRatio(tree, ratio));
    },
  };
}

/** The pointer's side of the control: a grab keeps the divider under the pointer until it is dropped. */
function useDividerDrag({
  source,
  divider,
  setDragging,
  moveFirstTo,
}: {
  readonly source: UiLayout;
  readonly divider: DividerBox | undefined;
  readonly setDragging: (dragging: boolean) => void;
  readonly moveFirstTo: (divider: DividerBox, first: number) => void;
}): Pick<DashboardLayoutControl, 'isGrabbed' | 'grab' | 'moveTo' | 'drop'> {
  const grab = useDividerGrab(source);

  const drop = useCallback(() => {
    grab.release();
    setDragging(false);
  }, [grab, setDragging]);

  return {
    isGrabbed: () => grab.current() !== undefined,
    grab: at => {
      if (divider === undefined) {
        return;
      }
      grab.hold(divider.range.first - cellAlong(divider, at));
      setDragging(true);
    },
    moveTo: at => {
      const held = grab.current();
      if (held !== undefined && divider !== undefined) {
        moveFirstTo(divider, cellAlong(divider, at) + held.offset);
      }
    },
    drop,
  };
}

/** Lays the dashboard out from its tree, and moves its divider by drag, by step and back to the tree's own ratio. */
export function useDashboardLayout({
  layout: source,
  preferences,
  size,
  runningLines,
  reservedRows,
  onError,
}: {
  readonly layout: UiLayout;
  readonly preferences: UiPreferencesStore;
  /** The whole terminal. */
  readonly size: TerminalSize;
  readonly runningLines: number;
  /** As in dashboardLayout. */
  readonly reservedRows: number;
  readonly onError: (message: string) => void;
}): DashboardLayoutControl {
  const { tree, dragging, setDragging, setRatio } = useDashboardTree({ source, preferences, onError });
  const layout = dashboardLayout(size, { layout: tree, runningLines, reservedRows });
  const { divider } = layout;

  const moveFirstTo = ({ range }: DividerBox, first: number) => {
    setRatio(ratioForFirst(range.total, first, range));
  };

  const drag = useDividerDrag({ source, divider, setDragging, moveFirstTo });

  return {
    layout,
    dragging,
    ...drag,
    nudge: direction => {
      if (divider !== undefined) {
        moveFirstTo(divider, divider.range.first + direction * STEP_CELLS[divider.direction]);
      }
    },
    reset: () => {
      setRatio(dashboardRatio(source));
    },
  };
}
