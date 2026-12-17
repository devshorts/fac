import { useEffect, useMemo, useState } from 'react';

import type { FactoryAppApi, TaskView } from '../../../engine/engine-contracts.js';
import type { WorktreeChangesRead } from '../../dashboard/use-worktree-changes.js';
import type { KeyBindingSet } from '../../key-binding-set.js';
import type { LineEditorState } from '../../line-editor.js';
import type { FileChatStatus, FilesTabData } from './files-panes.js';

import { FactoryError } from '../../../engine/errors.js';
import { ResumeAfterSayError } from '../../prompt-route.js';
import { useTaskDrafts } from '../../use-task-drafts.js';
import {
  changesKey,
  type ChangesRead,
  type ChangesRequest,
  type ChangesResult,
  readChangeSet,
} from './changes-read.js';
import { type FileChatSubject, sendFailureStatus, sendFileChat } from './file-chat.js';

export interface FilesTabSource {
  /** The task whose changed files are on screen, with or without the keys; undefined while Files is off screen. */
  readonly view: TaskView | undefined;
  /** How often HEAD is read, so a commit made during a run is noticed. */
  readonly pollMs: number;
  /** Counts the presses of the refresh key. */
  readonly refresh: number;
  /** What the Changes card and the detail pane show, so the tab reads again when they change. */
  readonly worktree: WorktreeChangesRead | undefined;
  /** The keys in effect. */
  readonly keyBindings: KeyBindingSet;
  /** Receives the message of an unexpected failure, unless the read is out of date. Must be stable between renders. */
  readonly onError: (message: string) => void;
}

export interface FilesTab {
  /** undefined while Files is off screen. */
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

const LOADING: ChangesRead = { kind: 'loading' };

/** The Files tab's state outside ViewState: the changes read from git, each task's draft and the last send's outcome. */
export function useFilesTab(app: FactoryAppApi, source: FilesTabSource): FilesTab {
  const { view, pollMs, refresh, worktree, keyBindings, onError } = source;
  const drafts = useTaskDrafts();
  const [sent, setSent] = useState<{ readonly taskId: string; readonly status: FileChatStatus } | undefined>();
  const taskId = view?.task.id;
  const head = useWorktreeHead(app, taskId, pollMs);
  const changes = useChangesRead(app, view && { view, head, refresh, worktree }, onError);
  const message = sent !== undefined && sent.taskId === taskId ? sent.status : undefined;

  const keys = {
    reload: keyBindings.firstKey('refresh-changes', 'files'),
    showMore: keyBindings.firstKey('show-more', 'diff'),
  };

  return {
    data: view === undefined ? undefined : { changes, message, keys },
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

/**
 * The changes of the shown task, read in the background each time `changesKey` changes. The last result stays until the
 * next one for the same task arrives; a read that a newer one, another task or a closed tab overtook changes nothing.
 */
function useChangesRead(
  app: Pick<FactoryAppApi, 'changeSet'>,
  request: ChangesRequest | undefined,
  onError: (message: string) => void
): ChangesRead {
  const [shown, setShown] = useState<{ readonly taskId: string; readonly result: ChangesResult } | undefined>();
  const taskId = request?.view.task.id;
  const key = request && changesKey(request);

  if (shown !== undefined && shown.taskId !== taskId) {
    setShown(undefined);
  }

  useEffect(() => {
    if (taskId === undefined) {
      return undefined;
    }

    let current = true;

    void readChangeSet(app, taskId).then(result => {
      if (!current) {
        return;
      }
      setShown({ taskId, result });
      if (result.kind === 'failed' && result.unexpected) {
        onError(result.message);
      }
    });

    return () => {
      current = false;
    };
  }, [app, taskId, key, onError]);

  return shown !== undefined && shown.taskId === taskId ? shown.result : LOADING;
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
