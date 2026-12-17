import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { SplitDirection, UiLayout } from '../layout/layout-schema.js';
import type { DividerBox } from '../layout/screen-boxes.js';
import type { UiPreferencesStore } from '../ui-preferences.js';

import { errorMessage } from '../../engine/errors.js';
import { dashboardRatio, saveDashboardRatio, withDashboardRatio, withSavedRatio } from '../layout/dashboard-ratio.js';
import { ratioForFirst, SPLIT_STEP_COLUMNS, SPLIT_STEP_ROWS, type TerminalSize } from '../screen-layout.js';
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

/** Owns the tree the dashboard is drawn from and its divider drag, and saves the ratio whenever it settles off a drag. */
export function useDashboardLayout({
  layout: source,
  preferences,
  size,
  runningLines,
  onError,
}: {
  readonly layout: UiLayout;
  readonly preferences: UiPreferencesStore;
  readonly size: TerminalSize;
  readonly runningLines: number;
  readonly onError: (message: string) => void;
}): DashboardLayoutControl {
  const [knownSource, setKnownSource] = useState(source);
  const [moved, setMoved] = useState<UiLayout | undefined>();
  const [dragging, setDragging] = useState(false);
  const grab = useDividerGrab(source);

  if (source !== knownSource) {
    setKnownSource(source);
    setMoved(undefined);
    setDragging(false);
  }

  const initial = useMemo(() => withSavedRatio(source, preferences), [source, preferences]);
  const tree = moved ?? initial;
  const layout = dashboardLayout(size, { layout: tree, runningLines });
  const { divider } = layout;

  useSavedDashboardRatio({ moved, source, initial, dragging, preferences, onError });

  const drop = useCallback(() => {
    grab.release();
    setDragging(false);
  }, [grab]);

  const moveFirstTo = ({ range }: DividerBox, first: number) => {
    setMoved(withDashboardRatio(tree, ratioForFirst(range.total, first, range)));
  };

  return {
    layout,
    dragging,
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
    nudge: direction => {
      if (divider !== undefined) {
        moveFirstTo(divider, divider.range.first + direction * STEP_CELLS[divider.direction]);
      }
    },
    reset: () => {
      setMoved(withDashboardRatio(tree, dashboardRatio(source)));
    },
  };
}
