import { useEffect, useMemo } from 'react';

import type { UiLayout } from './layout/layout-schema.js';
import type { LayoutSource } from './layout/layout-source.js';

import { layoutProblemLine } from './layout/layout-problem-text.js';

/** The layout in effect, read again on every poll; each new problem with the saved one goes to `onProblem`. */
export function useSavedLayout({
  layouts,
  tick,
  onProblem,
}: {
  readonly layouts: LayoutSource;
  /** From useTaskViews. */
  readonly tick: number;
  readonly onProblem: (message: string) => void;
}): UiLayout {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- each poll re-reads the saved layout
  const { layout, problem } = useMemo(() => layouts.current(), [layouts, tick]);

  useEffect(() => {
    if (problem !== undefined) {
      onProblem(layoutProblemLine(problem));
    }
  }, [problem, onProblem]);

  return layout;
}
