import { Box, useApp, useWindowSize, type Key } from 'ink';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type { FactoryAppApi, TaskView as TaskViewData } from '../engine/engine-contracts.js';
import { configForTask } from '../engine/task-workflow.js';
import { buildFileFlow } from '../graph/file-flow.js';
import { fileFlowTextLines } from '../graph/file-flow-text.js';
import { graphTextLines, type GraphTextLine } from '../graph/graph-text.js';
import { buildWorkflowGraph } from '../graph/workflow-graph.js';
import type { LinkOpener } from '../process/link-opener.js';
import type { TaskState } from '../tasks/task-state.js';
import { RunChatCache } from '../views/run-chat-cache.js';
import { RunLogLinkScanner } from '../views/run-log-link-scanner.js';
import { gateKeyFile, stagePersona, waitingLabel } from '../views/task-labels.js';
import { dashboardRows } from '../views/task-order.js';
import type { Mode, Screen, StagePickMode } from './app-mode.js';
import { clampIndex } from './clamp.js';
import { pbcopyClipboard, type Clipboard } from './clipboard.js';
import { Dashboard } from './dashboard/dashboard.js';
import { EMPTY_DETAIL, readTaskDetail } from './dashboard/task-detail-data.js';
import { suspendingHandoff, type TerminalHandoff } from './editor-launch.js';
import { GraphOverlay, graphViewportLines, nextGraphTab, type GraphTab } from './graph-overlay.js';
import { HelpOverlay, helpLines, KeyFooter } from './help-overlay.js';
import {
  errorMessage,
  keyActionHandlers,
  sendLine,
  type DispatchedAction,
  type PendingApproval,
  type PickedStage,
  type TuiControls,
} from './key-actions.js';
import { resolveKeyAction, type KeyScope } from './key-bindings.js';
import { EMPTY_EDITOR, type LineEditorState } from './line-editor.js';
import { LineInput } from './line-input.js';
import { routeMouse } from './mouse-routing.js';
import {
  DASHBOARD_SPLIT,
  DASHBOARD_SPLIT_MIN_COLUMNS,
  helpLayout,
  nudgeSplit,
  ratioForLeft,
  SPLIT_STEP_COLUMNS,
  taskViewPaneBoxes,
  type SplitRatio,
} from './screen-layout.js';
import { StatusRow, StatusText } from './status-row.js';
import { ChatInput } from './task-view/chat-input.js';
import { readTaskViewData } from './task-view/task-view-data.js';
import { stepFocus, viewKeyScope, type FocusKey } from './task-view/task-view-focus.js';
import { clampScroll, FOLLOW, INITIAL_VIEW, showFile, type ViewState } from './task-view/task-view-state.js';
import { TaskView } from './task-view/task-view.js';
import type { MouseEvent } from './terminal/mouse-events.js';
import { useTerminalInput } from './terminal/terminal-input.js';
import { TerminalMouseMode, type MouseModeControl } from './terminal/terminal-mouse-mode.js';
import { StyledLineText } from './text/styled-line.js';
import { span, type StyledLine } from './text/styled-text.js';
import { clipSpans } from './text/word-wrap.js';
import { UNSAVED_UI_PREFERENCES, type UiPreferences, type UiPreferencesStore } from './ui-preferences.js';
import { useTaskViews } from './use-task-views.js';
import { buildDashboardFrame, buildViewFrame, selectedArtifactRow, selectedLinkOf, type ViewFrame } from './view-frame.js';

export const POLL_MS = 1000;

export interface TuiAppProps {
  readonly app: FactoryAppApi;
  /** $VISUAL/$EDITOR value used for R, n and f. */
  readonly editor: string;
  readonly pollMs?: number;
  readonly clipboard?: Clipboard;
  readonly linkOpener: LinkOpener;
  /** Defaults to suspending Ink around a spawnSync. */
  readonly handoff?: TerminalHandoff;
  /** SGR mouse reporting switch; defaults to one that writes nothing. */
  readonly mouse?: MouseModeControl;
  /** Ids the queue started just before launch; named on the first status line. */
  readonly startedFromQueue?: readonly string[];
  /** URL of the live `fac web` server, read on every poll; undefined when none runs. */
  readonly dashboardUrl: () => string | undefined;
  /** Where the dashboard split ratio is loaded from and saved to; defaults to a store that keeps nothing. */
  readonly preferences?: UiPreferencesStore;
}

interface StatusLine {
  text: string;
  error: boolean;
}

const LIST_SCREEN: Screen = { kind: 'list' };
const STACKED_SPLIT_NOTICE = `Widen the terminal to ${DASHBOARD_SPLIT_MIN_COLUMNS} columns to resize the panes.`;

/** A grabbed dashboard divider: the list width is the pointer column plus grabOffset. */
interface DividerDrag {
  readonly grabOffset: number;
}

function selectionAfterMove(visible: readonly TaskViewData[], selected: TaskViewData | undefined, delta: number) {
  const index = selected === undefined ? 0 : visible.indexOf(selected);
  return visible[clampIndex(index + delta, visible.length)]?.task.id;
}

function launchStatus(startedFromQueue: readonly string[]): string {
  if (startedFromQueue.length === 0) return '';
  return `Started ${startedFromQueue.join(', ')} from the queue.`;
}

function keyScopeOf(mode: Mode, frame: ViewFrame | undefined): KeyScope {
  if (mode.kind === 'confirm') return 'confirm';
  if (mode.kind === 'help') return 'help';
  if (mode.kind === 'graph') return 'graph';
  if (mode.kind === 'stage-pick') return 'stage-pick';
  return frame === undefined ? 'list' : viewKeyScope(frame.shown);
}

function pickedStage(mode: Mode): PickedStage | undefined {
  if (mode.kind !== 'stage-pick') return undefined;
  const stage = mode.stages[mode.index];
  return stage === undefined ? undefined : { taskId: mode.taskId, stage };
}

function splitPreferences(ratio: SplitRatio): UiPreferences {
  return ratio === undefined ? {} : { dashboardSplit: ratio };
}

function confirmLine(pending: PendingApproval, width: number): StyledLine {
  return { spans: clipSpans([span(`Approve ${pending.stage} for ${pending.taskId}? y/n`, 'yellow', { bold: true })], width) };
}

function stagePickLine(mode: StagePickMode, width: number): StyledLine {
  const stages = mode.stages.flatMap((stage, index) => [
    span('  ', 'text'),
    index === mode.index ? span(stage, 'ink', { background: 'cyan' }) : span(stage, 'cyan'),
  ]);
  return { spans: clipSpans([span(`Resume ${mode.taskId} from:`, 'cyan', { bold: true }), ...stages], width) };
}

const SILENT_MOUSE: MouseModeControl = new TerminalMouseMode(() => undefined);

export function App({
  app,
  editor,
  pollMs = POLL_MS,
  clipboard = pbcopyClipboard,
  linkOpener,
  handoff,
  mouse = SILENT_MOUSE,
  startedFromQueue = [],
  dashboardUrl,
  preferences = UNSAVED_UI_PREFERENCES,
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
  const [chatDrafts, setChatDrafts] = useState<ReadonlyMap<string, LineEditorState>>(new Map());
  const [splitRatio, setSplitRatio] = useState<SplitRatio>(() => preferences.load().dashboardSplit);
  const savedSplit = useRef(splitRatio);
  // A ref, because a press and the motion after it can arrive in one stdin chunk and share a render closure.
  const drag = useRef<DividerDrag | undefined>(undefined);
  const [dragging, setDragging] = useState(false);
  const setDividerDrag = useCallback((next: DividerDrag | undefined) => {
    drag.current = next;
    setDragging(next !== undefined);
  }, []);
  const chats = useMemo(() => new RunChatCache(app), [app]);
  const links = useMemo(() => new RunLogLinkScanner(app), [app]);

  useEffect(() => mouse.setEnabled(mouseOn), [mouse, mouseOn]);

  // Saves from committed state: every report in one stdin chunk sees the same closure, so a release read
  // with the last moves would otherwise save the ratio from before them.
  useEffect(() => {
    if (dragging || splitRatio === savedSplit.current) return;
    try {
      preferences.save(splitPreferences(splitRatio));
      savedSplit.current = splitRatio;
    } catch (error) {
      notifyError(errorMessage(error));
    }
  }, [preferences, dragging, splitRatio, notifyError]);

  const onDashboard = screen.kind === 'list' && mode.kind === 'browse';
  useEffect(() => {
    if (!onDashboard) setDividerDrag(undefined);
  }, [onDashboard, setDividerDrag]);

  const rows = useMemo(() => dashboardRows(views, showAll), [views, showAll]);
  const visible = useMemo(() => rows.map((row) => row.view), [rows]);
  const graphTabs = useMemo((): Record<GraphTab, GraphTextLine[]> => {
    const { workflow, personas } = app.config;
    return {
      workflow: graphTextLines(buildWorkflowGraph({ workflow, personas })),
      files: fileFlowTextLines(buildFileFlow({ workflow, personas })),
    };
  }, [app]);
  const graphLines = mode.kind === 'graph' ? graphTabs[mode.tab] : graphTabs.workflow;
  const selected = visible.find((view) => view.task.id === selectedId) ?? visible[0];
  const viewed = screen.kind === 'view' ? views.find((view) => view.task.id === screen.taskId) : undefined;
  const current = viewed ?? selected;
  // tick forces a re-read of files and logs on every poll even when the task itself did not change.
  const detail = useMemo(() => (current ? readTaskDetail(app, current) : EMPTY_DETAIL), [app, current, tick]);
  const webUrl = useMemo(() => dashboardUrl(), [dashboardUrl, tick]);
  const nextFile = detail.files[fileCursor % Math.max(detail.files.length, 1)];

  const viewData = useMemo(
    () => (viewed ? readTaskViewData({ app, chats, links, view: viewed, files: detail.files }) : undefined),
    [app, chats, links, viewed, detail],
  );
  const frame = viewData === undefined ? undefined : buildViewFrame({ data: viewData, detail, viewState, size });
  const dashboard = buildDashboardFrame({ size, rows, selected, ratio: splitRatio });
  const help = helpLayout(size);
  const helpBottom = clampScroll(FOLLOW, helpLines(help.width).length, help.viewport);
  const graphHeight = graphViewportLines(help, graphLines.length);
  const scope = keyScopeOf(mode, frame);
  const shown = frame?.shown ?? viewState;
  const inputFocused = frame !== undefined && shown.tab === 'chat' && shown.focus === 'input' && mode.kind === 'browse';

  const keyFileOf = (task: Pick<TaskState, 'kind' | 'stage'>) => gateKeyFile(configForTask(app.config, task), task.stage);
  const waitingFor = (view: TaskViewData) => waitingLabel(view, keyFileOf(view.task));

  const scrollHelp = (delta: number) =>
    setMode((value) => (value.kind === 'help' ? { ...value, scroll: clampScroll(value.scroll + delta, helpBottom + help.viewport, help.viewport) } : value));

  const scrollGraph = (delta: number) =>
    setMode((value) => (value.kind === 'graph' ? { ...value, scroll: clampScroll(value.scroll + delta, graphLines.length, graphHeight) } : value));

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
      setDividerDrag(undefined);
      notify(mouseOn ? 'Mouse off: drag to select text.' : 'Mouse on.');
    },
    closeHelp: () => setMode({ kind: 'browse' }),
    openApproval: (pending) => {
      setMode({ kind: 'confirm', pending, returnTo: screen });
      setScreen({ kind: 'view', taskId: pending.taskId });
      const task = views.find((view) => view.task.id === pending.taskId)?.task;
      const keyFile = task === undefined ? undefined : keyFileOf(task);
      setViewState(showFile(frame === undefined ? INITIAL_VIEW : frame.shown, detail.files, keyFile));
    },
    closeApproval: () => {
      if (mode.kind === 'confirm') setScreen(mode.returnTo);
      setMode({ kind: 'browse' });
    },
    toggleAll: () => setShowAll((value) => !value),
    showHelp: () => setMode({ kind: 'help', scroll: 0 }),
    showGraph: () => setMode({ kind: 'graph', tab: 'workflow', scroll: 0 }),
    scrollGraph,
    switchGraphTab: () =>
      setMode((value) => (value.kind === 'graph' ? { kind: 'graph', tab: nextGraphTab(value.tab), scroll: 0 } : value)),
    closeGraph: () => setMode({ kind: 'browse' }),
    openStagePicker: (taskId, stages) => setMode({ kind: 'stage-pick', taskId, stages, index: stages.length - 1 }),
    moveStageHighlight: (delta) =>
      setMode((current) =>
        current.kind === 'stage-pick'
          ? { ...current, index: clampIndex(current.index + delta, current.stages.length) }
          : current,
      ),
    closeStagePicker: () => setMode({ kind: 'browse' }),
    quit: () => exit(),
    advanceFile: () => setFileCursor((value) => value + 1),
    nudgeSplit: (direction) => {
      if (dashboard.layout.arrangement !== 'split') {
        notify(STACKED_SPLIT_NOTICE);
        return;
      }
      setSplitRatio(nudgeSplit({ columns: size.columns, ratio: splitRatio, deltaColumns: direction * SPLIT_STEP_COLUMNS }, DASHBOARD_SPLIT));
    },
    resetSplit: () => setSplitRatio(undefined),
  };

  const runAction = (action: DispatchedAction) => {
    const handlers = keyActionHandlers({
      app,
      selected: current,
      nextFile,
      pendingApproval: mode.kind === 'confirm' ? mode.pending : undefined,
      pickedStage: pickedStage(mode),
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

  const onMouse = (event: MouseEvent) => {
    const command = routeMouse(event, { mode: mode.kind, frame, dashboard, visible, dragging: drag.current !== undefined });
    switch (command.kind) {
      case 'scroll-help':
        scrollHelp(command.delta);
        return;
      case 'close-help':
        setMode({ kind: 'browse' });
        return;
      case 'scroll-graph':
        scrollGraph(command.delta);
        return;
      case 'move-selection':
        controls.moveSelection(command.delta);
        return;
      case 'select-task':
        setSelectedId(command.taskId);
        setFileCursor(0);
        return;
      case 'view':
        setViewState(command.state);
        if (command.openUrl !== undefined) openLink(command.openUrl);
        return;
      case 'divider-grab':
        setDividerDrag({ grabOffset: dashboard.layout.list.width - command.x });
        return;
      case 'divider-move':
        if (drag.current !== undefined) {
          const left = command.x + drag.current.grabOffset;
          setSplitRatio(ratioForLeft(size.columns, left, DASHBOARD_SPLIT));
        }
        return;
      case 'divider-drop':
        setDividerDrag(undefined);
        return;
      case 'none':
        return;
    }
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
    sendLine(app, { purpose: mode.purpose, taskId: mode.taskId, text }, { notify, notifyError });
    refresh();
  };

  const sendFromChat = (text: string): boolean => {
    if (viewed === undefined) return false;
    const sent = sendLine(app, { purpose: 'talk', taskId: viewed.task.id, text }, { notify, notifyError });
    if (sent) refresh();
    return sent;
  };

  const chatInput: ReactNode =
    frame === undefined || viewed === undefined ? null : (
      <ChatInput
        focused={inputFocused}
        persona={stagePersona(configForTask(app.config, viewed.task), viewed.task.stage)?.persona}
        draft={chatDrafts.get(viewed.task.id) ?? EMPTY_EDITOR}
        onDraftChange={(draft) => setChatDrafts((drafts) => new Map(drafts).set(viewed.task.id, draft))}
        onSubmit={sendFromChat}
        onKeyAction={runAction}
        width={taskViewPaneBoxes(frame.layout).chatInput.width}
      />
    );

  const statusContent = (): ReactNode => {
    if (mode.kind === 'confirm') return <StyledLineText line={confirmLine(mode.pending, size.columns)} />;
    if (mode.kind === 'stage-pick') return <StyledLineText line={stagePickLine(mode, size.columns)} />;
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
    return <StatusText text={status.text} error={status.error} width={size.columns} webUrl={webUrl} />;
  };

  const body = (): ReactNode => {
    if (mode.kind === 'help') {
      return <HelpOverlay layout={help} scroll={Math.min(mode.scroll, helpBottom)} />;
    }
    if (mode.kind === 'graph') {
      return (
        <GraphOverlay tab={mode.tab} lines={graphLines} layout={help} scroll={clampScroll(mode.scroll, graphLines.length, graphHeight)} />
      );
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
      <Dashboard
        rows={rows}
        selected={selected}
        showAll={showAll}
        waitingFor={waitingFor}
        resumeCommand={detail.resumeCommand}
        files={detail.files}
        nextFile={nextFile}
        layout={dashboard.layout}
        dividerActive={dragging}
      />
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
