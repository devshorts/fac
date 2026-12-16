import { useState } from 'react';

import { EMPTY_EDITOR, type LineEditorState } from './line-editor.js';

/** The unsent text of one input, kept for each task while the app runs. */
export interface TaskDrafts {
  /** An empty editor for a task without a draft, or for no task. */
  of(taskId: string | undefined): LineEditorState;
  /** Does nothing for no task. */
  set(taskId: string | undefined, draft: LineEditorState): void;
}

export function useTaskDrafts(): TaskDrafts {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, LineEditorState>>(new Map());

  return {
    of: taskId => (taskId === undefined ? undefined : drafts.get(taskId)) ?? EMPTY_EDITOR,
    set: (taskId, draft) => {
      if (taskId !== undefined) {
        setDrafts(current => new Map(current).set(taskId, draft));
      }
    },
  };
}
