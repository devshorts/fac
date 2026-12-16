import { useEffect, useMemo, useState } from 'react';

import type { FactoryAppApi, TaskView } from '../../../engine/engine-contracts.js';
import type { WorktreeChangesRead } from '../../dashboard/use-worktree-changes.js';
import type { KeyBindingSet } from '../../key-binding-set.js';
import type { LineEditorState } from '../../line-editor.js';
import type { FileChatStatus, FilesTabData } from './files-panes.js';

import { FactoryError } from '../../../engine/errors.js';
import { KeyedMemo } from '../../keyed-memo.js';
import { ResumeAfterSayError } from '../../prompt-route.js';
import { useTaskDrafts } from '../../use-task-drafts.js';
import { changesKey, type ChangesRead, readChangeSet } from './changes-read.js';
import { type FileChatSubject, sendFailureStatus, sendFileChat } from './file-chat.js';

export interface FilesTabSource {
  /** The task whose Files tab shows; undefined while any other screen or tab shows. */
  readonly view: TaskView | undefined;
  /** How often HEAD is read, so a commit made during a run is noticed. */
  readonly pollMs: number;
  /** Counts the presses of the refresh key. */
  readonly refresh: number;
  /** What the Changes card and the detail pane show, so the tab reads again when they change. */
  readonly worktree: WorktreeChangesRead | undefined;
  /** The keys in effect. */
  readonly keyBindings: KeyBindingSet;
}

export interface FilesTab {
  /** undefined while the tab does not show. */
  readonly data: FilesTabData | undefined;
  /** The task's unsent message. */
  readonly draft: LineEditorState;
  readonly setDraft: (draft: LineEditorState) => void;
  /**
   * Sends a message about the file or hunk and shows the outcome under the diff. Returns true when delivered, even if
   * the task then failed to resume.
   */
  send(about: Pick<FileChatSubject, 'file' | 'hunk'>, text: string): boolean;
  clearReport(): void;
}

/** The Files tab's state outside ViewState: the changes read from git, each task's draft and the last send's outcome. */
export function useFilesTab(
  app: FactoryAppApi,
  { view, pollMs, refresh, worktree, keyBindings }: FilesTabSource
): FilesTab {
  const changes = useMemo(() => new KeyedMemo<ChangesRead>(), []);
  const drafts = useTaskDrafts();
  const [sent, setSent] = useState<{ readonly taskId: string; readonly status: FileChatStatus } | undefined>();
  const taskId = view?.task.id;
  const head = useWorktreeHead(app, taskId, pollMs);

  if (view === undefined) {
    changes.forget();
  }
  const message = sent !== undefined && sent.taskId === taskId ? sent.status : undefined;

  const read = (shown: TaskView) =>
    changes.read(changesKey({ view: shown, head, refresh, worktree }), () => readChangeSet(app, shown.task.id));

  const keys = {
    reload: keyBindings.firstKey('refresh-changes', 'files'),
    showMore: keyBindings.firstKey('show-more', 'diff'),
  };

  return {
    data: view === undefined ? undefined : { changes: read(view), message, keys },
    draft: drafts.of(taskId),
    setDraft: draft => {
      drafts.set(taskId, draft);
    },
    send: (about, text) => {
      if (view === undefined) {
        return false;
      }
      const { task } = view;
      try {
        setSent({ taskId: task.id, status: { spans: sendFileChat(app, { task, ...about, text }), error: false } });

        return true;
      } catch (error) {
        setSent({ taskId: task.id, status: sendFailureStatus(error) });

        return error instanceof ResumeAfterSayError;
      }
    },
    clearReport: () => {
      setSent(undefined);
    },
  };
}

/** The task worktree's HEAD, read on its own poll and not on every render: scrolling must not wait on git. */
function useWorktreeHead(app: FactoryAppApi, taskId: string | undefined, pollMs: number): string | undefined {
  const [polls, setPolls] = useState(0);

  useEffect(() => {
    if (taskId === undefined) {
      return undefined;
    }

    const timer = setInterval(() => {
      setPolls(value => value + 1);
    }, pollMs);

    return () => {
      clearInterval(timer);
    };
  }, [taskId, pollMs]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- each poll must read the worktree again
  return useMemo(() => (taskId === undefined ? undefined : readHead(app, taskId)), [app, taskId, polls]);
}

/** undefined when git cannot say; the change read then reports the failure. */
function readHead(app: Pick<FactoryAppApi, 'worktreeHead'>, taskId: string): string | undefined {
  try {
    return app.worktreeHead(taskId);
  } catch (error) {
    if (error instanceof FactoryError) {
      return undefined;
    }
    throw error;
  }
}
