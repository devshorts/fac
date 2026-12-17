import { useState } from 'react';

import type { TaskView } from '../engine/engine-contracts.js';
import type { TaskState } from '../tasks/task-state.js';
import type { TaskDrafts } from './use-task-drafts.js';

import { hearsBriefMessages } from '../tasks/brief-chat.js';
import { isEmptyDraft } from './line-editor.js';

/** The inputs that send to the brief agent and get their text back. */
export type BriefInput = 'chat' | 'prompt';

export interface BriefSend {
  readonly input: BriefInput;
  readonly text: string;
}

export interface BriefSends {
  /**
   * Keeps the text until the update it started ends; does nothing for a task whose messages go to a stage. A later
   * send for the task replaces it.
   */
  remember(task: Pick<TaskState, 'id' | 'kind' | 'runs' | 'status'>, send: BriefSend): void;
}

/** 'lost' is an update that failed; 'settled' one that ended well, or a message that the first stage gets. */
function outcomeOf(view: TaskView | undefined): 'lost' | 'pending' | 'settled' {
  if (view === undefined || !hearsBriefMessages(view.task)) {
    return 'settled';
  }
  switch (view.briefChat?.status) {
    case 'waiting':
    case 'updating':
      return 'pending';
    case 'failed':
      return 'lost';
    case 'idle':
    case undefined:
      return 'settled';
  }
}

/** Puts the text of a failed brief update back in the input it was sent from, unless that input has newer text. */
export function useBriefSends(
  views: readonly TaskView[],
  drafts: Readonly<Record<BriefInput, TaskDrafts>>
): BriefSends {
  const [sends, setSends] = useState<ReadonlyMap<string, BriefSend>>(new Map());
  const [checkedViews, setCheckedViews] = useState(views);

  if (views !== checkedViews) {
    setCheckedViews(views);

    const outcomes = [...sends].map(([taskId, send]) => ({
      taskId,
      send,
      outcome: outcomeOf(views.find(view => view.task.id === taskId)),
    }));

    for (const { taskId, send, outcome } of outcomes) {
      const input = drafts[send.input];
      if (outcome === 'lost' && isEmptyDraft(input.of(taskId))) {
        input.set(taskId, { text: send.text });
      }
    }

    if (outcomes.some(({ outcome }) => outcome !== 'pending')) {
      setSends(
        new Map(outcomes.flatMap(({ taskId, send, outcome }) => (outcome === 'pending' ? [[taskId, send]] : [])))
      );
    }
  }

  return {
    remember: (task, send) => {
      if (hearsBriefMessages(task)) {
        setSends(current => new Map(current).set(task.id, send));
      }
    },
  };
}
