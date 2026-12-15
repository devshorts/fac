import { useEffect, useMemo, useState } from 'react';

import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import { FactoryError } from '../../engine/errors.js';
import { EMPTY_EDITOR, type LineEditorState } from '../line-editor.js';
import { ChangesMemo } from './changes-memo.js';
import type { FileChatStatus, FilesTabData } from './files-panes.js';

export interface FilesTabSource {
  /** The task whose Files tab shows; undefined while any other screen or tab shows. */
  readonly view: TaskView | undefined;
  /** How often HEAD is read, so a commit made during a run is noticed. */
  readonly pollMs: number;
  /** Counts the presses of the refresh key. */
  readonly refresh: number;
}

export interface FilesTab {
  /** undefined while the tab does not show. */
  readonly data: FilesTabData | undefined;
  /** The task's unsent message. */
  readonly draft: LineEditorState;
  setDraft(draft: LineEditorState): void;
  /** Shows the outcome of a send under the diff. */
  report(status: FileChatStatus): void;
  clearReport(): void;
}

/** The Files tab's state outside ViewState: the changes read from git, each task's draft and the last send's outcome. */
export function useFilesTab(app: FactoryAppApi, { view, pollMs, refresh }: FilesTabSource): FilesTab {
  const changes = useMemo(() => new ChangesMemo(), []);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, LineEditorState>>(new Map());
  const [sent, setSent] = useState<{ readonly taskId: string; readonly status: FileChatStatus } | undefined>();
  const taskId = view?.task.id;
  const head = useWorktreeHead(app, taskId, pollMs);

  if (view === undefined) changes.forget();
  const message = sent !== undefined && sent.taskId === taskId ? sent.status : undefined;
  return {
    data: view === undefined ? undefined : { changes: changes.read(app, { view, head, refresh }), message },
    draft: (taskId === undefined ? undefined : drafts.get(taskId)) ?? EMPTY_EDITOR,
    setDraft: (draft) => {
      if (taskId !== undefined) setDrafts((current) => new Map(current).set(taskId, draft));
    },
    report: (status) => {
      if (taskId !== undefined) setSent({ taskId, status });
    },
    clearReport: () => setSent(undefined),
  };
}

/** The task worktree's HEAD, read on its own poll: the app refreshes after every key, and scrolling must not wait on git. */
function useWorktreeHead(app: FactoryAppApi, taskId: string | undefined, pollMs: number): string | undefined {
  const [polls, setPolls] = useState(0);
  useEffect(() => {
    if (taskId === undefined) return undefined;
    const timer = setInterval(() => setPolls((value) => value + 1), pollMs);
    return () => clearInterval(timer);
  }, [taskId, pollMs]);

  return useMemo(() => (taskId === undefined ? undefined : readHead(app, taskId)), [app, taskId, polls]);
}

/** undefined when git cannot say; the change read then reports the failure. */
function readHead(app: Pick<FactoryAppApi, 'worktreeHead'>, taskId: string): string | undefined {
  try {
    return app.worktreeHead(taskId);
  } catch (error) {
    if (error instanceof FactoryError) return undefined;
    throw error;
  }
}
