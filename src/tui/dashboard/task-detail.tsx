import type { TaskView } from '../../engine/engine-contracts.js';
import { Card } from '../card.js';
import type { DashboardLayout } from '../screen-layout.js';
import { TextViewport } from '../text/text-viewport.js';
import { taskDetailLines } from './task-list-lines.js';

export interface TaskDetailProps {
  readonly view: TaskView | undefined;
  /** What the task waits on the user for; shown first when set. */
  readonly waiting: string | undefined;
  readonly resumeCommand: string | undefined;
  readonly files: readonly string[];
  /** The file the next f press opens. */
  readonly nextFile: string | undefined;
  readonly layout: DashboardLayout;
  /** Highlight the left border: the divider is grabbed. */
  readonly dividerActive: boolean;
}

export function TaskDetail({ view, waiting, resumeCommand, files, nextFile, layout, dividerActive }: TaskDetailProps) {
  const lines =
    view === undefined ? [] : taskDetailLines({ view, waiting, resumeCommand, files, nextFile, width: layout.detailWidth });
  return (
    <Card
      focused={false}
      width={layout.detail.width}
      height={layout.detail.height}
      highlightEdge={dividerActive ? 'left' : undefined}
    >
      <TextViewport lines={lines} scroll={0} height={layout.detailRows} emptyText="" position={false} />
    </Card>
  );
}
