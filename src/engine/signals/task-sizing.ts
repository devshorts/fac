import type { TaskSize } from '../../config/schema.js';
import type { TaskSizing } from '../../tasks/task-state.js';

/** A given size never changes; otherwise the signal replaces the current size. */
export function withSizeSignal(current: TaskSizing | undefined, signal: TaskSize): TaskSizing {
  return current?.source === 'given' ? current : { value: signal, source: 'signal' };
}
