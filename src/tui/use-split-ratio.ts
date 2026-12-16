import { useCallback, useEffect, useRef, useState } from 'react';

import type { SplitRatioStore } from './ui-preferences.js';

import { errorMessage } from '../engine/errors.js';
import { nudgeSplit, ratioForFirst, type SplitRatio, type SplitSpec } from './screen-layout.js';

export interface SplitRatioOptions {
  readonly store: SplitRatioStore;
  readonly spec: SplitSpec;
  /** Outer cells the split divides, along its axis. */
  readonly total: number;
  readonly onError: (message: string) => void;
}

export interface SplitRatioControl {
  readonly ratio: SplitRatio;
  /** Committed state, for rendering the grabbed divider. */
  readonly dragging: boolean;
  /** Reads the grab as of the latest report, including one earlier in the same stdin chunk. */
  readonly isGrabbed: () => boolean;
  /** Grabs the divider with the pointer at cell `pointer` of the axis while the first child is `firstSize` cells. */
  readonly grab: (pointer: number, firstSize: number) => void;
  /** Moves a grabbed divider with the pointer at cell `pointer`; does nothing when nothing is grabbed. */
  readonly moveTo: (pointer: number) => void;
  readonly drop: () => void;
  readonly nudge: (delta: number) => void;
  readonly reset: () => void;
}

/** A grabbed divider: the first child's size is the pointer's cell plus grabOffset. */
interface DividerGrab {
  readonly grabOffset: number;
}

/** Owns one split's ratio and divider drag, and saves the ratio whenever it settles off a drag. */
export function useSplitRatio({ store, spec, total, onError }: SplitRatioOptions): SplitRatioControl {
  const [ratio, setRatio] = useState<SplitRatio>(() => store.load());
  const saved = useRef(ratio);
  // A ref, because a press and the motion after it can arrive in one stdin chunk and share a render closure.
  const grabbed = useRef<DividerGrab | undefined>(undefined);
  const [dragging, setDragging] = useState(false);

  const setGrab = useCallback((next: DividerGrab | undefined) => {
    grabbed.current = next;
    setDragging(next !== undefined);
  }, []);

  // Saves from committed state: every report in one stdin chunk sees the same closure, so a release read
  // with the last moves would otherwise save the ratio from before them.
  useEffect(() => {
    if (dragging || ratio === saved.current) {
      return;
    }
    try {
      store.save(ratio);
      saved.current = ratio;
    } catch (error) {
      onError(errorMessage(error));
    }
  }, [store, dragging, ratio, onError]);

  const isGrabbed = useCallback(() => grabbed.current !== undefined, []);

  const grab = useCallback(
    (pointer: number, firstSize: number) => {
      setGrab({ grabOffset: firstSize - pointer });
    },
    [setGrab]
  );

  const drop = useCallback(() => {
    setGrab(undefined);
  }, [setGrab]);

  const reset = useCallback(() => {
    setRatio(undefined);
  }, []);

  const moveTo = (pointer: number) => {
    if (grabbed.current === undefined) {
      return;
    }
    setRatio(ratioForFirst(total, pointer + grabbed.current.grabOffset, spec));
  };

  const nudge = (delta: number) => {
    setRatio(nudgeSplit({ total, ratio, delta }, spec));
  };

  return { ratio, dragging, isGrabbed, grab, moveTo, drop, nudge, reset };
}
