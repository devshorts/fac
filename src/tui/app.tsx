import { Box, useApp, useWindowSize, type Key } from 'ink';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';

import type { FactoryAppApi, TaskView as TaskViewData } from '../engine/engine-contracts.js';
import { configForTask } from '../engine/task-workflow.js';
import { graphTextLines } from '../graph/graph-text.js';
import { buildWorkflowGraph } from '../graph/workflow-graph.js';
import type { TaskState } from '../tasks/task-state.js';
import { gateKeyFile, stagePersona, waitingLabel } from '../views/task-labels.js';
import { dashboardRows } from '../views/task-order.js';
import { ChatInput } from './chat-input.js';
import { pbcopyClipboard, type Clipboard } from './clipboard.js';
import { suspendingHandoff, type TerminalHandoff } from './editor-launch.js';
import { HelpOverlay, helpLines, KeyFooter } from './help-overlay.js';
import { dashboardRegions, hitTest, taskViewRegions, type HitRegion } from './hit-regions.js';
import {
  keyActionHandlers,
  submitLine,
  type DispatchedAction,
  type LinePurpose,
  type PendingApproval,
  type TuiControls,
} from './key-actions.js';
import { resolveKeyAction, type KeyScope } from './key-bindings.js';
import { LineInput } from './line-input.js';
import { macLinkOpener, type LinkOpener } from './link-opener.js';
import type { MouseEvent } from './mouse-events.js';
import { overviewWindows, type OverviewWindows } from './overview-windows.js';
import { RunChatCache } from './run-chat-cache.js';
import { RunLogLinkScanner } from './run-log-link-scanner.js';
import {
  dashboardLayout,
  helpLayout,
  innerWidth,
  listWindowStart,
  taskViewLayout,
  taskViewPaneBoxes,
  viewportFor,
  type DashboardLayout,
  type TaskViewLayout,
  type TerminalSize,
} from './screen-layout.js';
import { StatusRow, StatusText } from './status-row.js';
import { StyledLineText } from './styled-line.js';
import { span, type StyledLine } from './styled-text.js';
import { EMPTY_DETAIL, readTaskDetail, type TaskDetailData } from './task-detail-data.js';
import { TaskDetail } from './task-detail.js';
import { TaskList } from './task-list.js';
import { TaskView } from './task-view.js';
import { readTaskViewData, type TaskViewData as ViewModelData } from './task-view-data.js';
import { stepFocus, stepMouse, viewKeyScope, WHEEL_LINES, type FocusContext, type FocusKey, type MouseContext } from './task-view-focus.js';
import { artifactLines, overviewCards, textTabLines } from './task-view-model.js';
import { clampScroll, FOLLOW, INITIAL_VIEW, resolveView, showFile, type ViewState } from './task-view-state.js';
import { TerminalMouseMode, type MouseModeControl } from './terminal-mouse-mode.js';
import { useTerminalInput } from './terminal-input.js';
import { clipSpans } from './word-wrap.js';

export const POLL_MS = 1000;

export interface TuiAppProps {
  readonly app: FactoryAppApi;
  /** $VISUAL/$EDITOR value used for R, n and f. */
  readonly editor: string;
  readonly pollMs?: number;
  readonly clipboard?: Clipboard;
  readonly linkOpener?: LinkOpener;
  /** Defaults to suspending Ink around a spawnSync. */
  readonly handoff?: TerminalHandoff;
  /** SGR mouse reporting switch; defaults to one that writes nothing. */
  readonly mouse?: MouseModeControl;
  /** Ids the queue started just before launch; named on the first status line. */
  readonly startedFromQueue?: readonly string[];
}

type Screen = { kind: 'list' } | { kind: 'view'; taskId: string };

type Mode =
  | { kind: 'browse' }
  | { kind: 'help'; scroll: number }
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

/** Everything one frame of the task view is drawn from; the hit regions read the same values. */
interface ViewFrame {
  readonly data: ViewModelData;
  readonly layout: TaskViewLayout;
  readonly shown: ViewState;
  readonly lines: readonly StyledLine[];
  readonly scroll: number;
  readonly windows: OverviewWindows;
  readonly selectableRows: readonly number[];
  readonly regions: readonly HitRegion[];
  readonly focus: FocusContext;
  readonly mouse: MouseContext;
}

function launchStatus(startedFromQueue: readonly string[]): string {
  if (startedFromQueue.length === 0) return '';
  return `Started ${startedFromQueue.join(', ')} from the queue.`;
}

function viewPanes(frame: Pick<ViewFrame, 'shown' | 'lines' | 'scroll' | 'windows'>) {
  const text = { lines: frame.lines, scroll: frame.scroll };
  switch (frame.shown.tab) {
    case 'overview':
      return {
        'overview-brief': frame.windows.brief,
        'overview-artifacts': frame.windows.artifacts,
        'overview-decisions': frame.windows.decisions,
        'overview-live-chat': frame.windows.liveChat,
      };
    case 'chat':
      return { 'chat-history': text };
    case 'files':
      return { 'files-reader': text };
    default:
      return { text };
  }
}

function buildViewFrame(request: {
  data: ViewModelData;
  detail: TaskDetailData;
  viewState: ViewState;
  size: TerminalSize;
}): ViewFrame {
  const { data, detail, size } = request;
  const { model } = data;
  const fileCount = detail.files.length;
  const layout = taskViewLayout({
    ...size,
    fileNames: detail.files,
    decisionCount: model.decisions.length,
    artifactRows: artifactLines(model.artifacts, innerWidth(size.columns)).lines.length,
  });
  const shown = resolveView(request.viewState, fileCount);
  const content = { chat: model.chat, files: data.files, logTitle: detail.logTitle, logLines: detail.logLines };
  const lines = textTabLines(shown, content, layout);
  const viewport = viewportFor(shown.tab, layout);
  const scroll = clampScroll(shown.scroll, lines.length, viewport);
  const cards = overviewCards(model, layout.overview);
  const windows = overviewWindows(cards, { layout: layout.overview, state: shown });
  const selectableRows = cards.artifacts.selectableRows;
  const focus = { fileCount, linkCount: model.artifacts.links.length, lineCount: lines.length, viewport };
  const panes = viewPanes({ shown, lines, scroll, windows });
  const regions = taskViewRegions({ layout, state: shown, fileCount, panes, artifactRows: selectableRows });
  return { data, layout, shown, lines, scroll, windows, selectableRows, regions, focus, mouse: { ...focus, cards: windows.mouseCards } };
}

interface DashboardFrame {
  readonly layout: DashboardLayout;
  readonly regions: readonly HitRegion[];
}

function buildDashboardFrame(size: TerminalSize, visible: readonly TaskViewData[], selected: TaskViewData | undefined): DashboardFrame {
  const layout = dashboardLayout(size);
  const index = selected === undefined ? 0 : Math.max(visible.indexOf(selected), 0);
  const windowStart = listWindowStart(index, visible.length, layout.listRows);
  return { layout, regions: dashboardRegions({ layout, windowStart, taskCount: visible.length }) };
}

function keyScopeOf(mode: Mode, frame: ViewFrame | undefined): KeyScope {
  if (mode.kind === 'confirm') return 'confirm';
  if (mode.kind === 'help') return 'help';
  return frame === undefined ? 'list' : viewKeyScope(frame.shown);
}

function selectedLinkOf(frame: ViewFrame | undefined): string | undefined {
  if (frame === undefined || frame.shown.tab !== 'overview' || frame.shown.focus !== 'panel') return undefined;
  const { links } = frame.data.model.artifacts;
  return links[Math.min(frame.shown.link, links.length - 1)]?.url;
}

function selectedArtifactRow(frame: ViewFrame): number | undefined {
  return frame.selectableRows[Math.min(frame.shown.link, frame.selectableRows.length - 1)];
}

function confirmLine(pending: PendingApproval, width: number): StyledLine {
  return { spans: clipSpans([span(`Approve ${pending.stage} for ${pending.taskId}? y/n`, 'yellow', { bold: true })], width) };
}

const SILENT_MOUSE: MouseModeControl = new TerminalMouseMode(() => undefined);

export function App({
  app,
  editor,
  pollMs = POLL_MS,
  clipboard = pbcopyClipboard,
  linkOpener = macLinkOpener,
  handoff,
  mouse = SILENT_MOUSE,
  startedFromQueue = [],
}: TuiAppProps) {
  const { exit, suspendTerminal } = useApp();
  const size = useWindowSize();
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
  const [mouseOn, setMouseOn] = useState(app.config.workflow.tui.mouse);
  const chats = useMemo(() => new RunChatCache(app), [app]);
  const links = useMemo(() => new RunLogLinkScanner(app), [app]);

  useEffect(() => mouse.setEnabled(mouseOn), [mouse, mouseOn]);

  const visible = useMemo(() => dashboardRows(views, showAll).map((row) => row.view), [views, showAll]);
  const graphLines = useMemo(
    () => graphTextLines(buildWorkflowGraph({ workflow: app.config.workflow, personas: app.config.personas })),
    [app],
  );
  // The task list stays above the overlay: one row per task (or the empty notice), its title and its border.
  const graphHeight = graphViewportLines({ rows: size.rows, listRows: Math.max(visible.length, 1) + 3 });
  const selected = visible.find((view) => view.task.id === selectedId) ?? visible[0];
  const viewed = screen.kind === 'view' ? views.find((view) => view.task.id === screen.taskId) : undefined;
  const current = viewed ?? selected;
  // tick forces a re-read of files and logs on every poll even when the task itself did not change.
  const detail = useMemo(() => (current ? readTaskDetail(app, current) : EMPTY_DETAIL), [app, current, tick]);
  const nextFile = detail.files[fileCursor % Math.max(detail.files.length, 1)];

  const viewData = useMemo(
    () => (viewed ? readTaskViewData({ app, chats, links, view: viewed, files: detail.files }) : undefined),
    [app, chats, links, viewed, detail],
  );
  const frame = viewData === undefined ? undefined : buildViewFrame({ data: viewData, detail, viewState, size });
  const dashboard = buildDashboardFrame(size, visible, selected);
  const help = helpLayout(size);
  const helpBottom = clampScroll(FOLLOW, helpLines(help.width).length, help.viewport);
  const scope = keyScopeOf(mode, frame);
  const shown = frame?.shown ?? viewState;
  const inputFocused = frame !== undefined && shown.tab === 'chat' && shown.focus === 'input' && mode.kind === 'browse';

  const keyFileOf = (task: Pick<TaskState, 'kind' | 'stage'>) => gateKeyFile(configForTask(app.config, task), task.stage);
  const waitingFor = (view: TaskViewData) => waitingLabel(view, keyFileOf(view.task));

  const scrollHelp = (delta: number) =>
    setMode((value) => (value.kind === 'help' ? { ...value, scroll: clampScroll(value.scroll + delta, helpBottom + help.viewport, help.viewport) } : value));

  const navigate = (key: FocusKey) => {
    if (mode.kind === 'help') {
      scrollHelp(key === 'up' ? -1 : 1);
      return;
    }
    if (frame === undefined) return;
    const step = stepFocus(frame.shown, key, frame.focus);
    if (step.closeView) setScreen(LIST_SCREEN);
    else setViewState(step.state);
  };

  const controls: TuiControls = {
    notify,
    askLine: (purpose, taskId) => {
      if (purpose === 'talk' && frame !== undefined) {
        setViewState({ ...frame.shown, tab: 'chat', focus: 'input', scroll: FOLLOW });
        return;
      }
      setMode({ kind: 'line', purpose, taskId });
    },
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
    navigate,
    toggleMouse: () => {
      setMouseOn(!mouseOn);
      notify(mouseOn ? 'Mouse off: drag to select text.' : 'Mouse on.');
    },
    closeHelp: () => setMode({ kind: 'browse' }),
    openApproval: (pending) => {
      setMode({ kind: 'confirm', pending, returnTo: screen });
      setScreen({ kind: 'view', taskId: pending.taskId });
      setViewState(showFile(frame === undefined ? INITIAL_VIEW : frame.shown, detail.files, gateKeyFile(app.config, pending.stage)));
    },
    closeApproval: () => {
      if (mode.kind === 'confirm') setScreen(mode.returnTo);
      setMode({ kind: 'browse' });
    },
    toggleAll: () => setShowAll((value) => !value),
    showHelp: () => setMode({ kind: 'help', scroll: 0 }),
    quit: () => exit(),
    advanceFile: () => setFileCursor((value) => value + 1),
  };

  const runAction = (action: DispatchedAction) => {
    const handlers = keyActionHandlers({
      app,
      selected: current,
      nextFile,
      pendingApproval: mode.kind === 'confirm' ? mode.pending : undefined,
      selectedLink: selectedLinkOf(frame),
      launcher: { handoff: handoff ?? suspendingHandoff(suspendTerminal, mouse), editor },
      clipboard,
      linkOpener,
      controls,
    });
    // Run the handler inside the key event: Ink gives state set there sync priority, which commits before
    // the next stdin read. State set from a later microtask waits for a Scheduler task, and a key read
    // before that task runs sees the old state.
    new Promise<void>((resolve) => resolve(handlers[action]()))
      .catch((error: unknown) => notifyError(errorMessage(error)))
      .finally(refresh);
  };

  const openLink = (url: string) => {
    try {
      linkOpener.open(url);
      notify(`Opened ${url}`);
    } catch (error) {
      notifyError(errorMessage(error));
    }
  };

  const onDashboardMouse = (event: MouseEvent) => {
    const target = hitTest(dashboard.regions, event);
    if (target?.kind !== 'pane' || target.pane !== 'dashboard-list') return;
    if (event.kind === 'wheel') {
      controls.moveSelection(event.button === 'up' ? -1 : 1);
      return;
    }
    const clicked = target.row === undefined ? undefined : visible[target.row];
    if (event.kind === 'press' && event.button === 'left' && clicked !== undefined) {
      setSelectedId(clicked.task.id);
      setFileCursor(0);
    }
  };

  const onMouse = (event: MouseEvent) => {
    if (mode.kind === 'help') {
      if (event.kind === 'wheel') scrollHelp(event.button === 'up' ? -WHEEL_LINES : WHEEL_LINES);
      else if (event.kind === 'press') setMode({ kind: 'browse' });
      return;
    }
    if (mode.kind !== 'browse') return;
    if (frame === undefined) {
      onDashboardMouse(event);
      return;
    }
    const step = stepMouse(frame.shown, { event, target: hitTest(frame.regions, event) }, frame.mouse);
    setViewState(step.state);
    if (step.openUrl !== undefined) openLink(step.openUrl);
  };

  const onKey = (input: string, key: Key) => {
    const action = resolveKeyAction(input, key, scope);
    if (action !== undefined && action !== 'send-message') runAction(action);
  };

  useTerminalInput(
    { onKey, onMouse },
    { isActive: mode.kind !== 'line' && !inputFocused, mouseActive: mode.kind !== 'line' && mouseOn },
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

  const sendFromChat = (text: string): boolean => {
    if (viewed === undefined) return false;
    try {
      notify(submitLine(app, { purpose: 'talk', taskId: viewed.task.id, text }));
      refresh();
      return true;
    } catch (error) {
      notifyError(errorMessage(error));
      return false;
    }
  };

  const persona = viewed === undefined ? undefined : stagePersona(app.config, viewed.task.stage)?.persona;
  const chatInput: ReactNode =
    frame === undefined ? null : (
      <ChatInput
        focused={inputFocused}
        placeholder={inputFocused ? (persona === undefined ? 'type a message' : `type a message to ${persona}`) : 'down to type a message'}
        onSubmit={sendFromChat}
        onKeyAction={runAction}
        width={taskViewPaneBoxes(frame.layout).chatInput.width}
      />
    );

  const statusContent = (): ReactNode => {
    if (mode.kind === 'confirm') return <StyledLineText line={confirmLine(mode.pending, size.columns)} />;
    if (mode.kind === 'line') {
      return (
        <LineInput
          prompt={`${mode.purpose === 'reply' ? 'Reply to' : 'Say to'} ${mode.taskId}:`}
          onSubmit={submit}
          onCancel={() => {
            setMode({ kind: 'browse' });
            notify('Cancelled.');
          }}
          width={size.columns}
        />
      );
    }
    return <StatusText text={status.text} error={status.error} width={size.columns} />;
  };

  const body = (): ReactNode => {
    if (mode.kind === 'help') {
      return <HelpOverlay layout={help} scroll={Math.min(mode.scroll, helpBottom)} />;
    }
    if (frame !== undefined) {
      return (
        <TaskView
          model={frame.data.model}
          state={frame.shown}
          layout={frame.layout}
          fileNames={detail.files}
          lines={frame.lines}
          scroll={frame.scroll}
          overview={frame.windows}
          selectedArtifactRow={selectedArtifactRow(frame)}
          chatInput={chatInput}
        />
      );
    }
    return (
      <Box flexDirection={dashboard.layout.arrangement === 'split' ? 'row' : 'column'} flexShrink={0}>
        <TaskList views={visible} selectedId={selected?.task.id} showAll={showAll} waitingFor={waitingFor} layout={dashboard.layout} />
        <TaskDetail
          view={selected}
          waiting={selected === undefined ? undefined : waitingFor(selected)}
          resumeCommand={detail.resumeCommand}
          files={detail.files}
          nextFile={nextFile}
          layout={dashboard.layout}
        />
      </Box>
    );
  };

  return (
    <Box flexDirection="column" height={size.rows} overflow="hidden">
      {body()}
      <StatusRow width={size.columns}>{statusContent()}</StatusRow>
      <KeyFooter scope={scope} width={size.columns} />
    </Box>
  );
}
