import type { DashboardLayout } from '../screen-layout.js';
import type { ScrollWindow } from '../text/scroll-window.js';
import type { StyledLine } from '../text/styled-text.js';

import { Card } from '../card.js';
import { ScrolledText } from '../text/scrolled-text.js';

export interface TaskDetailProps {
  /** detailPaneLines of the selected task at layout.detailWidth; [] with no task. */
  readonly lines: readonly StyledLine[];
  /** detailWindow of the lines. */
  readonly window: ScrollWindow;
  /** Cyan border while the pane's prompt or gate questions have the keys. */
  readonly focused: boolean;
  readonly layout: DashboardLayout;
  /** Highlight the left border: the divider is grabbed. */
  readonly dividerActive: boolean;
}

export function TaskDetail({ lines, window, focused, layout, dividerActive }: TaskDetailProps) {
  return (
    <Card
      focused={focused}
      width={layout.detail.width}
      height={layout.detail.height}
      highlightEdge={dividerActive ? 'left' : undefined}
    >
      <ScrolledText lines={lines} window={window} rows={layout.detailRows} />
    </Card>
  );
}
