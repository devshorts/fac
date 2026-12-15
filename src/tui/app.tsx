import { Box, Text, useApp, useInput } from 'ink';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import { orderTasks } from '../views/task-order.js';
import { pbcopyClipboard, type Clipboard } from './clipboard.js';
import { suspendingHandoff, type TerminalHandoff } from './editor-launch.js';
import { HelpOverlay, KeyFooter } from './help-overlay.js';
import { keyActionHandlers, submitLine, type LinePurpose, type TuiControls } from './key-actions.js';
import { resolveKeyAction, type KeyAction } from './key-bindings.js';
import { LineInput } from './line-input.js';
import { LogTail } from './log-tail.js';
import { EMPTY_DETAIL, readTaskDetail } from './task-detail-data.js';
import { TaskDetail } from './task-detail.js';
import { TaskList } from './task-list.js';

export const POLL_MS = 1000;

export interface TuiAppProps {
  readonly app: FactoryAppApi;
  /** $VISUAL/$EDITOR value used for R, n and f. */
  readonly editor: string;
  readonly pollMs?: number;
  readonly clipboard?: Clipboard;
  /** Defaults to suspending Ink around a spawnSync. */
  readonly handoff?: TerminalHandoff;
}

type Mode = { kind: 'browse' } | { kind: 'help' } | { kind: 'line'; purpose: LinePurpose; taskId: string };

interface StatusLine {
  text: string;
  error: boolean;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function useTaskViews(app: FactoryAppApi, pollMs: number, onError: (message: string) => void) {
  const [state, setState] = useState<{ views: TaskView[]; tick: number }>({ views: [], tick: 0 });

  const refresh = useCallback(() => {
    try {
      const views = app.listTasks();
      setState((current) => ({ views, tick: current.tick + 1 }));
    } catch (error) {
      onError(errorMessage(error));
    }
  }, [app, onError]);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, pollMs);
    return () => clearInterval(timer);
  }, [refresh, pollMs]);

  return { ...state, refresh };
}

function selectionAfterMove(visible: readonly TaskView[], selected: TaskView | undefined, delta: number) {
  const index = selected === undefined ? 0 : visible.indexOf(selected);
  const next = Math.min(Math.max(index + delta, 0), visible.length - 1);
  return visible[next]?.task.id;
}

export function App({ app, editor, pollMs = POLL_MS, clipboard = pbcopyClipboard, handoff }: TuiAppProps) {
  const { exit, suspendTerminal } = useApp();
  const [status, setStatus] = useState<StatusLine>({ text: 'Press ? for keys.', error: false });
  const notify = useCallback((text: string) => setStatus({ text, error: false }), []);
  const notifyError = useCallback((text: string) => setStatus({ text, error: true }), []);
  const { views, tick, refresh } = useTaskViews(app, pollMs, notifyError);
  const [showAll, setShowAll] = useState(false);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [fileCursor, setFileCursor] = useState(0);
  const [mode, setMode] = useState<Mode>({ kind: 'browse' });

  const visible = useMemo(() => orderTasks(views, showAll), [views, showAll]);
  const selected = visible.find((view) => view.task.id === selectedId) ?? visible[0];
  // tick forces a re-read of files and logs on every poll even when the task itself did not change.
  const detail = useMemo(() => (selected ? readTaskDetail(app, selected) : EMPTY_DETAIL), [app, selected, tick]);
  const nextFile = detail.files[fileCursor % Math.max(detail.files.length, 1)];

  const controls: TuiControls = {
    notify,
    askLine: (purpose, taskId) => setMode({ kind: 'line', purpose, taskId }),
    moveSelection: (delta) => {
      setSelectedId(selectionAfterMove(visible, selected, delta));
      setFileCursor(0);
    },
    toggleAll: () => setShowAll((current) => !current),
    showHelp: () => setMode({ kind: 'help' }),
    quit: () => exit(),
    advanceFile: () => setFileCursor((current) => current + 1),
  };

  const runAction = (action: KeyAction) => {
    const handlers = keyActionHandlers({
      app,
      selected,
      nextFile,
      launcher: { handoff: handoff ?? suspendingHandoff(suspendTerminal), editor },
      clipboard,
      controls,
    });
    Promise.resolve()
      .then(handlers[action])
      .catch((error: unknown) => notifyError(errorMessage(error)))
      .finally(refresh);
  };

  useInput(
    (input, key) => {
      if (mode.kind === 'help') {
        setMode({ kind: 'browse' });
        return;
      }
      const action = resolveKeyAction(input, key);
      if (action !== undefined) {
        runAction(action);
      }
    },
    { isActive: mode.kind !== 'line' },
  );

  const submit = (text: string) => {
    if (mode.kind !== 'line') {
      return;
    }
    setMode({ kind: 'browse' });
    if (text.length === 0) {
      notify('Cancelled (empty).');
      return;
    }
    try {
      notify(submitLine(app, { purpose: mode.purpose, taskId: mode.taskId, text }));
    } catch (error) {
      notifyError(errorMessage(error));
    }
    refresh();
  };

  return (
    <Box flexDirection="column">
      <TaskList views={visible} selectedId={selected?.task.id} showAll={showAll} />
      {mode.kind === 'help' ? <HelpOverlay /> : null}
      {mode.kind !== 'help' && selected !== undefined ? (
        <>
          <TaskDetail view={selected} resumeCommand={detail.resumeCommand} files={detail.files} nextFile={nextFile} />
          <LogTail title={detail.logTitle} lines={detail.logLines} />
        </>
      ) : null}
      {mode.kind === 'line' ? (
        <LineInput
          prompt={`${mode.purpose === 'reply' ? 'Reply to' : 'Say to'} ${mode.taskId}:`}
          onSubmit={submit}
          onCancel={() => {
            setMode({ kind: 'browse' });
            notify('Cancelled.');
          }}
        />
      ) : (
        <Text color={status.error ? 'red' : undefined} wrap="truncate-end">
          {status.text}
        </Text>
      )}
      <KeyFooter />
    </Box>
  );
}
