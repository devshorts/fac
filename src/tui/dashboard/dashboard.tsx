import { Box } from 'ink';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { DashboardRow } from '../../views/task-order.js';
import type { DashboardLayout } from '../screen-layout.js';
import { TaskDetail } from './task-detail.js';
import { TaskList } from './task-list.js';

export interface DashboardProps {
  readonly rows: readonly DashboardRow[];
  readonly selected: TaskView | undefined;
  readonly showAll: boolean;
  readonly waitingFor: (view: TaskView) => string | undefined;
  readonly resumeCommand: string | undefined;
  readonly files: readonly string[];
  /** The file the next f press opens. */
  readonly nextFile: string | undefined;
  readonly layout: DashboardLayout;
  /** The divider is grabbed; its border columns show highlighted while the panes sit side by side. */
  readonly dividerActive: boolean;
}

/** The task list beside (or above) the detail of the selected task. */
export function Dashboard(props: DashboardProps) {
  const { rows, selected, showAll, waitingFor, resumeCommand, files, nextFile, layout } = props;
  const dividerActive = props.dividerActive && layout.arrangement === 'split';
  return (
    <Box flexDirection={layout.arrangement === 'split' ? 'row' : 'column'} flexShrink={0}>
      <TaskList rows={rows} selectedId={selected?.task.id} showAll={showAll} waitingFor={waitingFor} layout={layout} dividerActive={dividerActive} />
      <TaskDetail
        view={selected}
        waiting={selected === undefined ? undefined : waitingFor(selected)}
        resumeCommand={resumeCommand}
        files={files}
        nextFile={nextFile}
        layout={layout}
        dividerActive={dividerActive}
      />
    </Box>
  );
}
