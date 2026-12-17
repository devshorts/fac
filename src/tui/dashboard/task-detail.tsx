import type { ReactNode } from 'react';

import type { ScrollWindow } from '../text/scroll-window.js';
import type { StyledLine } from '../text/styled-text.js';

import { Card } from '../card.js';
import { ScrolledText } from '../text/scrolled-text.js';
import { type DashboardLayout, dividerEdge } from './dashboard-layout.js';

export interface TaskDetailProps {
  /** detailPaneLines of the selected task at layout.detailWidth; [] with no task. */
  readonly lines: readonly StyledLine[];
  /** detailWindow of the lines. */
  readonly window: ScrollWindow;
  /** The talk pane, drawn under the lines; null when it does not show. */
  readonly talk: ReactNode;
  /** Cyan border while the pane's prompt, gate questions or message input have the keys. */
  readonly focused: boolean;
  readonly layout: DashboardLayout;
  /** Highlight the border on the divider, which is grabbed. */
  readonly dividerActive: boolean;
}

export function TaskDetail({ lines, window, talk, focused, layout, dividerActive }: TaskDetailProps) {
  return (
    <Card
      focused={focused}
      width={layout.detail.width}
      height={layout.detail.height}
      highlightEdge={dividerActive ? dividerEdge(layout, 'detail') : undefined}
    >
      <ScrolledText lines={lines} window={window} />
      {talk}
    </Card>
  );
}
