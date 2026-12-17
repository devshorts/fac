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
  /** Cyan border while the pane's prompt or gate questions have the keys. */
  readonly focused: boolean;
  readonly layout: DashboardLayout;
  /** Highlight the border on the divider, which is grabbed. */
  readonly dividerActive: boolean;
}

export function TaskDetail({ lines, window, focused, layout, dividerActive }: TaskDetailProps) {
  return (
    <Card
      focused={focused}
      width={layout.detail.width}
      height={layout.detail.height}
      highlightEdge={dividerActive ? dividerEdge(layout, 'detail') : undefined}
    >
      <ScrolledText lines={lines} window={window} />
    </Card>
  );
}
