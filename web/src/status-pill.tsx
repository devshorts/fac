import type { TaskView } from '../../src/engine/tasks/view/task-view.js';

import { pillLabel, statusTone } from './task-row-view.js';

export function StatusPill({ view }: { view: TaskView }) {
  return <span className={`pill tone-${statusTone(view)}`}>{pillLabel(view)}</span>;
}
