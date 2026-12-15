import { Box, Text, useApp, useInput, useWindowSize } from 'ink';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { FactoryAppApi, TaskView as TaskViewData } from '../engine/engine-contracts.js';
import { configForTask } from '../engine/task-workflow.js';
import { graphTextLines } from '../graph/graph-text.js';
import { buildWorkflowGraph } from '../graph/workflow-graph.js';
import type { TaskState } from '../tasks/task-state.js';
import { gateKeyFile, waitingLabel } from '../views/task-labels.js';
import { dashboardRows } from '../views/task-order.js';
import { pbcopyClipboard, type Clipboard } from './clipboard.js';
import { suspendingHandoff, type TerminalHandoff } from './editor-launch.js';
import { GraphOverlay, graphViewportLines } from './graph-overlay.js';
import { HelpOverlay, KeyFooter } from './help-overlay.js';
import { keyActionHandlers, submitLine, type LinePurpose, type PendingApproval, type TuiControls } from './key-actions.js';
import { resolveKeyAction, type KeyAction, type KeyScope } from './key-bindings.js';
import { LineInput } from './line-input.js';
import { macLinkOpener, type LinkOpener } from './link-opener.js';
import { RunChatCache } from './run-chat-cache.js';
import { EMPTY_DETAIL, readTaskDetail } from './task-detail-data.js';
import { TaskDetail } from './task-detail.js';
import { TaskList, taskListBodyLines } from './task-list.js';
import { TaskView } from './task-view.js';
import { readTaskViewData } from './task-view-data.js';
import { textTabLines } from './task-view-model.js';
import {
  clampScroll,
  INITIAL_VIEW,
  moveLink,
  resolveView,
  scrollBy,
  showFile,
  stepTab,
  VIEW_VIEWPORT_LINES,
  viewTabs,
  type ViewState,
} from './task-view-state.js';

export const POLL_MS = 1000;

/** Columns taken by the task view's border and padding. */
const VIEW_CHROME_COLUMNS = 4;
const DEFAULT_COLUMNS = 100;

export interface TuiAppProps {
  readonly app: FactoryAppApi;
  /** $VISUAL/$EDITOR value used for R, n and f. */
  readonly editor: string;
  readonly pollMs?: number;
  readonly clipboard?: Clipboard;
  readonly linkOpener?: LinkOpener;
  /** Defaults to suspending Ink around a spawnSync. */
  readonly handoff?: TerminalHandoff;
  /** Ids the queue started just before launch; named on the first status line. */
  readonly startedFromQueue?: readonly string[];
}

type Screen = { kind: 'list' } | { kind: 'view'; taskId: string };

type Mode =
  | { kind: 'browse' }
  | { kind: 'help' }
  | { kind: 'graph'; scroll: number }
  | { kind: 'line'; purpose: LinePurpose; taskId: string }
  | { kind: 'confirm'; pending: PendingApproval; returnTo: Screen };

interface StatusLine {
  text: string;
  error: boolean;
}

const LIST_SCREEN: Screen = { kind: 'list' };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function useTaskViews(app: FactoryAppApi, pollMs: number, onError: (message: string) => void) {
  const [state, setState] = useState<{ views: TaskViewData[]; tick: number }>({ views: [], tick: 0 });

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

function selectionAfterMove(visible: readonly TaskViewData[], selected: TaskViewData | undefined, delta: number) {
  const index = selected === undefined ? 0 : visible.indexOf(selected);
  const next = Math.min(Math.max(index + delta, 0), visible.length - 1);
  return visible[next]?.task.id;
}

function scopeOf(mode: Mode, inView: boolean): KeyScope {
  if (mode.kind === 'confirm') {
    return 'confirm';
  }
  if (mode.kind === 'graph') {
    return 'graph';
  }
  return inView ? 'view' : 'list';
}

function launchStatus(startedFromQueue: readonly string[]): string {
  if (startedFromQueue.length === 0) return 'Press ? for keys.';
  return `Started ${startedFromQueue.join(', ')} from the queue. Press ? for keys.`;
}

function StatusText({ mode, status }: { mode: Mode; status: StatusLine }) {
  if (mode.kind === 'confirm') {
    const { pending } = mode;
    return <Text bold color="yellow">{`Approve ${pending.stage} for ${pending.taskId}? y/n`}</Text>;
  }
  return (
    <Text color={status.error ? 'red' : undefined} wrap="truncate-end">
      {status.text}
    </Text>
  );
}

export function App({
  app,
  editor,
  pollMs = POLL_MS,
  clipboard = pbcopyClipboard,
  linkOpener = macLinkOpener,
  handoff,
  startedFromQueue = [],
}: TuiAppProps) {
  const { exit, suspendTerminal } = useApp();
  const { columns, rows: terminalRows } = useWindowSize();
  const [status, setStatus] = useState<StatusLine>({ text: launchStatus(startedFromQueue), error: false });
  const notify = useCallback((text: string) => setStatus({ text, error: false }), []);
  const notifyError = useCallback((text: string) => setStatus({ text, error: true }), []);
  const { views, tick, refresh } = useTaskViews(app, pollMs, notifyError);
  const [showAll, setShowAll] = useState(false);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [fileCursor, setFileCursor] = useState(0);
  const [mode, setMode] = useState<Mode>({ kind: 'browse' });
  const [screen, setScreen] = useState<Screen>(LIST_SCREEN);
  const [viewState, setViewState] = useState<ViewState>(INITIAL_VIEW);
  const chats = useMemo(() => new RunChatCache(app), [app]);

  const rows = useMemo(() => dashboardRows(views, showAll), [views, showAll]);
  const visible = useMemo(() => rows.map((row) => row.view), [rows]);
  const graphLines = useMemo(
    () => graphTextLines(buildWorkflowGraph({ workflow: app.config.workflow, personas: app.config.personas })),
    [app],
  );
  // The task list stays above the overlay: one row per task and per group heading (or the empty notice), its title
  // and its border.
  const graphHeight = graphViewportLines({ rows: terminalRows, listRows: Math.max(taskListBodyLines(rows), 1) + 3 });
  const selected = visible.find((view) => view.task.id === selectedId) ?? visible[0];
  const viewed = screen.kind === 'view' ? views.find((view) => view.task.id === screen.taskId) : undefined;
  const current = viewed ?? selected;
  // tick forces a re-read of files and logs on every poll even when the task itself did not change.
  const detail = useMemo(() => (current ? readTaskDetail(app, current) : EMPTY_DETAIL), [app, current, tick]);
  const nextFile = detail.files[fileCursor % Math.max(detail.files.length, 1)];

  const width = (columns > 0 ? columns : DEFAULT_COLUMNS) - VIEW_CHROME_COLUMNS;
  const viewData = useMemo(
    () => (viewed ? readTaskViewData({ app, chats, view: viewed, files: detail.files, width }) : undefined),
    [app, chats, viewed, detail, width],
  );
  const tabs = viewTabs(detail.files);
  const shown = resolveView(viewState, tabs);
  const tabContent = viewData && {
    chat: viewData.model.chat,
    files: viewData.files,
    logTitle: detail.logTitle,
    logLines: detail.logLines,
  };
  const tabLines = tabContent ? textTabLines(shown.tab, tabContent, width) : [];
  const artifacts = viewData?.model.artifacts ?? [];
  const onOverview = viewed !== undefined && shown.tab.kind === 'overview';
  const selectedLink = onOverview ? artifacts[Math.min(shown.link, artifacts.length - 1)]?.url : undefined;

  const keyFileOf = (task: Pick<TaskState, 'kind' | 'stage'>) => gateKeyFile(configForTask(app.config, task), task.stage);
  const waitingFor = (view: TaskViewData) => waitingLabel(view, keyFileOf(view.task));

  const controls: TuiControls = {
    notify,
    askLine: (purpose, taskId) => setMode({ kind: 'line', purpose, taskId }),
    moveSelection: (delta) => {
      const nextId = selectionAfterMove(visible, selected, delta);
      if (nextId !== selected?.task.id) {
        setSelectedId(nextId);
        setFileCursor(0);
      }
    },
    select: (taskId) => setSelectedId(taskId),
    openView: () => {
      if (selected === undefined) return;
      setScreen({ kind: 'view', taskId: selected.task.id });
      setViewState(INITIAL_VIEW);
      setFileCursor(0);
    },
    closeView: () => setScreen(LIST_SCREEN),
    scroll: (delta) =>
      setViewState(
        shown.tab.kind === 'overview'
          ? moveLink(shown, delta, artifacts.length)
          : scrollBy(shown, { delta, lineCount: tabLines.length, viewport: VIEW_VIEWPORT_LINES }),
      ),
    stepTab: (delta) => setViewState(stepTab(shown, tabs, delta)),
    openApproval: (pending) => {
      setMode({ kind: 'confirm', pending, returnTo: screen });
      setScreen({ kind: 'view', taskId: pending.taskId });
      const task = views.find((view) => view.task.id === pending.taskId)?.task;
      setViewState(showFile(viewed ? shown : INITIAL_VIEW, tabs, task === undefined ? undefined : keyFileOf(task)));
    },
    closeApproval: () => {
      if (mode.kind === 'confirm') setScreen(mode.returnTo);
      setMode({ kind: 'browse' });
    },
    toggleAll: () => setShowAll((value) => !value),
    showHelp: () => setMode({ kind: 'help' }),
    showGraph: () => setMode({ kind: 'graph', scroll: 0 }),
    scrollGraph: (delta) =>
      setMode((current) =>
        current.kind === 'graph'
          ? { kind: 'graph', scroll: clampScroll(current.scroll + delta, graphLines.length, graphHeight) }
          : current,
      ),
    closeGraph: () => setMode({ kind: 'browse' }),
    quit: () => exit(),
    advanceFile: () => setFileCursor((value) => value + 1),
  };

  const runAction = (action: KeyAction) => {
    const handlers = keyActionHandlers({
      app,
      selected: current,
      nextFile,
      pendingApproval: mode.kind === 'confirm' ? mode.pending : undefined,
      selectedLink,
      launcher: { handoff: handoff ?? suspendingHandoff(suspendTerminal), editor },
      clipboard,
      linkOpener,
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
      const action = resolveKeyAction(input, key, scopeOf(mode, viewed !== undefined));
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

  const lineInput: ReactNode =
    mode.kind === 'line' ? (
      <LineInput
        prompt={`${mode.purpose === 'reply' ? 'Reply to' : 'Say to'} ${mode.taskId}:`}
        onSubmit={submit}
        onCancel={() => {
          setMode({ kind: 'browse' });
          notify('Cancelled.');
        }}
      />
    ) : null;
  const inputInChat = viewed !== undefined && shown.tab.kind === 'chat' && mode.kind === 'line' && mode.purpose === 'talk';

  const body = (): ReactNode => {
    if (mode.kind === 'help') {
      return <HelpOverlay />;
    }
    if (mode.kind === 'graph') {
      const scroll = clampScroll(mode.scroll, graphLines.length, graphHeight);
      return <GraphOverlay lines={graphLines} scroll={scroll} height={graphHeight} />;
    }
    if (viewed !== undefined && viewData !== undefined) {
      const scroll = clampScroll(shown.scroll, tabLines.length, VIEW_VIEWPORT_LINES);
      return (
        <TaskView
          model={viewData.model}
          tabs={tabs}
          state={shown}
          lines={tabLines}
          scroll={scroll}
          chatInput={inputInChat ? lineInput : undefined}
        />
      );
    }
    return selected === undefined ? null : (
      <TaskDetail
        view={selected}
        waiting={waitingFor(selected)}
        resumeCommand={detail.resumeCommand}
        files={detail.files}
        nextFile={nextFile}
      />
    );
  };

  return (
    <Box flexDirection="column">
      {viewed === undefined ? (
        <TaskList rows={rows} selectedId={selected?.task.id} showAll={showAll} waitingFor={waitingFor} />
      ) : null}
      {body()}
      {lineInput !== null && !inputInChat ? lineInput : <StatusText mode={mode} status={status} />}
      <KeyFooter scope={scopeOf(mode, viewed !== undefined)} />
    </Box>
  );
}
