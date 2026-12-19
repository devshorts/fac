import type { BriefChatView } from '../../engine/tasks/view/task-view.js';

/** What became of the task's brief update, e.g. "T-001: the brief update failed: the brief agent exited with code 2". */
export function briefUpdateResult(taskId: string, briefChat: BriefChatView | undefined): string {
  return `${taskId}: ${resultText(briefChat)}`;
}

function resultText(briefChat: BriefChatView | undefined): string {
  switch (briefChat?.status) {
    case 'failed':
      return `the brief update failed: ${briefChat.error}`;
    case 'updating':
      return 'another process is updating the brief';
    case 'waiting':
      return 'no agent has read the message yet';
    case 'idle':
    case undefined:
      return 'the brief update ended';
  }
}
