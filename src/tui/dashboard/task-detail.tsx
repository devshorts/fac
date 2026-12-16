import type { DashboardLayout } from '../screen-layout.js';
import type { StyledLine } from '../text/styled-text.js';

import { Card } from '../card.js';
import { TextViewport } from '../text/text-viewport.js';

export interface TaskDetailProps {
  /** detailPaneLines of the selected task at layout.detailWidth; [] with no task. */
  readonly lines: readonly StyledLine[];
  /** Cyan border while the pane's prompt has the keys. */
  readonly focused: boolean;
  readonly layout: DashboardLayout;
  /** Highlight the left border: the divider is grabbed. */
  readonly dividerActive: boolean;
}

export function TaskDetail({ lines, focused, layout, dividerActive }: TaskDetailProps) {
  return (
    <Card
      focused={focused}
      width={layout.detail.width}
      height={layout.detail.height}
      highlightEdge={dividerActive ? 'left' : undefined}
    >
      <TextViewport lines={lines} scroll={0} height={layout.detailRows} emptyText="" position={false} />
    </Card>
  );
}
