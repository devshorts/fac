import { useMemo, useState } from 'react';

import type { TaskRow } from '../../src/web/web-api-contracts.js';

import { TERMINAL_STATUSES } from '../../src/tasks/task-state.js';
import { TaskTable } from './task-table.js';

function isFinished(row: TaskRow): boolean {
  return TERMINAL_STATUSES.has(row.view.task.status);
}

function emptyText(all: readonly TaskRow[] | undefined, visible: readonly TaskRow[] | undefined): string | undefined {
  if (all?.length === 0) {
    return 'No tasks. Create one with fac new <title>.';
  }

  return visible?.length === 0
    ? 'Every task is done, cancelled or split. Check Show done, cancelled and split to list them.'
    : undefined;
}

/** The task table; done, cancelled and split tasks stay hidden until the toggle is checked. */
export function TasksSection(props: {
  stages: readonly string[];
  rows: readonly TaskRow[] | undefined;
  selectedId: string | undefined;
  onSelect: (taskId: string) => void;
  now: Date;
}) {
  const [showFinished, setShowFinished] = useState(false);
  const all = props.rows;
  const finishedCount = all?.filter(isFinished).length ?? 0;
  // A new array rebuilds the table's columns, which remounts the row buttons and drops their focus.
  const visible = useMemo(() => all?.filter(row => showFinished || !isFinished(row)), [all, showFinished]);

  const empty = emptyText(all, visible);

  return (
    <section data-section="tasks" aria-labelledby="tasks-heading">
      <div className="section-head">
        <h2 id="tasks-heading">Tasks{visible !== undefined && <span className="count"> ({visible.length})</span>}</h2>
        <label className="toggle">
          <input
            type="checkbox"
            checked={showFinished}
            onChange={event => {
              setShowFinished(event.target.checked);
            }}
          />{' '}
          Show done, cancelled and split ({finishedCount})
        </label>
      </div>
      {visible === undefined && <div className="muted">Loading tasks...</div>}
      {empty !== undefined && <div className="muted">{empty}</div>}
      {visible !== undefined && visible.length > 0 && (
        <TaskTable
          stages={props.stages}
          rows={visible}
          selectedId={props.selectedId}
          onSelect={props.onSelect}
          now={props.now}
        />
      )}
    </section>
  );
}
