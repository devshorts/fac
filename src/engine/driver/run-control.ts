import type { RunControl } from '../../runners/runner.js';
import type { InboxEvent } from '../../tasks/task-state.js';

/** What a run must do once `event` arrives: a cancel or stop ends it now, a pause after the turn. Stop beats pause. */
export function nextControl(current: RunControl, event: InboxEvent): RunControl {
  if (event.type === 'cancel' || event.type === 'stop') {
    return 'stop';
  }

  return event.type === 'pause' && current !== 'stop' ? 'pause' : current;
}

export function controlOf(events: readonly InboxEvent[]): RunControl {
  return events.reduce<RunControl>(nextControl, 'continue');
}
