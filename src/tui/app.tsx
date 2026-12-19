import { Box, type Key, useApp, useWindowSize } from 'ink';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';

import type { FactoryAppApi, TaskView as TaskViewData } from '../engine/engine-contracts.js';
import type { LinkOpener } from '../process/link-opener.js';
import type { AppMode, Mode, Screen, SearchTarget } from './app-mode.js';
import type { GateBoardsControl } from './gate-boards/gate-boards-keys.js';
import type { OptionBlock } from './gate-panel/gate-panel-lines.js';
import type { GateTalkControl } from './gate-talk/gate-talk-keys.js';
import type { KeyBindingSet } from './key-binding-set.js';
import type { KeyScope } from './key-scopes.js';
import type { LayoutSource } from './layout/layout-source.js';
import type { LayoutStore } from './layout/layout-store.js';
import type { StageTimelineView } from './task-view/stage-timeline-view.js';
import type { MouseEvent } from './terminal/mouse-events.js';

import { errorMessage } from '../engine/errors.js';
import { configForTask } from '../engine/workflow/task-workflow.js';
import { type RuntimeEnv, systemEnv } from '../env/runtime-env.js';
import { systemTimerScheduler, type TimerScheduler } from '../env/timer-scheduler.js';
import { fileFlowTextLines } from '../graph/file-flow-text.js';
import { buildFileFlow } from '../graph/file-flow.js';
import { type GraphTextLine, graphTextLines } from '../graph/graph-text.js';
import { buildWorkflowGraph } from '../graph/workflow-graph.js';
import { isStopped, type TaskState } from '../tasks/task-state.js';
import { summarizeChanges } from '../views/change-size.js';
import { gateBoardLinks } from '../views/gate-boards.js';
import { localBoardUrl } from '../views/local-board-url.js';
import { RunChatCache } from '../views/run-chat-cache.js';
import { RunLogLinkScanner } from '../views/run-log-link-scanner.js';
import { conversationOf, readConversation } from '../views/task-conversation.js';
import { gateKeyFile, messageRecipients, waitingLabel } from '../views/task-labels.js';
import { dashboardRows } from '../views/task-order.js';
import { clampIndex } from './clamp.js';
import { type Clipboard, pbcopyClipboard } from './clipboard.js';
import { BaseBranchWarning } from './dashboard/base-branch-warning.js';
import { Dashboard } from './dashboard/dashboard.js';
import { buildDetailPane, buildGatePane, gateTargetOf } from './dashboard/detail-pane.js';
import { type DetailScroll, detailScrollAt, scrollDetailBy } from './dashboard/detail-scroll.js';
import {
  lostPromptNotice,
  NO_PROMPT,
  type PromptFocus,
  settledPromptFocus,
  typingInto,
} from './dashboard/prompt-focus.js';
import { raisedHiddenGate } from './dashboard/raised-gate.js';
import { EMPTY_DETAIL, readAttention, readDetailPane, readTaskDetail } from './dashboard/task-detail-data.js';
import { hiddenUnderIn, keptSelection, selectedIn } from './dashboard/task-list-content.js';
import { runningListLines } from './dashboard/task-list-window.js';
import { useBaseBranchFailure } from './dashboard/use-base-branch-failure.js';
import { useDashboardLayout } from './dashboard/use-dashboard-layout.js';
import { useTaskList } from './dashboard/use-task-list.js';
import { useWorktreeChanges } from './dashboard/use-worktree-changes.js';
import { DecisionsOverlay, decisionsView, nextDecisionsFilter } from './decisions-overlay.js';
import { suspendingHandoff, type TerminalHandoff } from './editor-launch.js';
import { gateFooter } from './gate-footer.js';
import { highlightedBlock, isLabelInView, revealOption, stepGatePanel } from './gate-panel/gate-panel-scroll.js';
import {
  type GatePanelFocus,
  type GateTarget,
  highlightedBoard,
  highlightedOwnText,
  highlightsOther,
  pickHighlighted,
  type ShownGate,
  typeOwnText,
} from './gate-panel/gate-panel-state.js';
import { useGatePanels } from './gate-panel/use-gate-panels.js';
import { buildGateTalkPane, conversationScroll } from './gate-talk/gate-talk-layout.js';
import { GateTalkPane } from './gate-talk/gate-talk-pane.js';
import { useGateTalk } from './gate-talk/use-gate-talk.js';
import { GraphOverlay, type GraphTab, nextGraphTab } from './graph-overlay.js';
import { helpLines, HelpOverlay, KeyFooter } from './help-overlay.js';
import {
  changesTasks,
  type DispatchedAction,
  isDispatchedAction,
  keyActionHandlers,
  type TuiControls,
} from './key-actions.js';
import { KeyBindingsProvider } from './key-bindings-context.js';
import { workingText } from './layout-request/layout-request-text.js';
import { type LayoutRequester, useLayoutRequest } from './layout-request/use-layout-request.js';
import { DEFAULT_LAYOUT_SOURCE } from './layout/layout-source.js';
import {
  draftForMode,
  type EditMode,
  EMPTY_EDITOR,
  isEmptyDraft,
  isInserting,
  type LineEditorState,
} from './line-editor.js';
import { useLineInputKeys } from './line-input-keys.js';
import { LineInput } from './line-input.js';
import { routeMouse } from './mouse-routing.js';
import { NewTaskCard } from './new-task-card.js';
import {
  blankForm,
  failedForm,
  formInput,
  formStatus,
  newTaskConfirmation,
  type NewTaskForm,
  openForm,
  toggleBrainstorm,
} from './new-task-form.js';
import { pauseKeyFooterEffect } from './pause-key.js';
import { confirmPrompt, type PendingConfirm } from './pending-confirm.js';
import { promptLabels, promptRoute, replyToGate, reportSent, sayToAgent, sendPrompt } from './prompt-route.js';
import { helpLayout, overlayTextRows, taskViewPaneBoxes } from './screen-layout.js';
import { SearchInput } from './search-input.js';
import { useStagePicker } from './stage-picker/use-stage-picker.js';
import { StatusRow, StatusText } from './status-row.js';
import { ChatInput, type ChatInputProps } from './task-view/chat-input.js';
import { FileChatInput } from './task-view/files/file-chat-input.js';
import {
  moveHunk,
  openFileChat,
  rememberChange,
  searchChanges,
  showMoreDiff,
  toggleFolder,
} from './task-view/files/files-transitions.js';
import { useFilesTab } from './task-view/files/use-files-tab.js';
import { StageBarsView } from './task-view/stage-bars-view.js';
import { readTaskViewData } from './task-view/task-view-data.js';
import { type FocusKey, gateTabFocus, scrollText, stepFocus, viewKeyScope } from './task-view/task-view-focus.js';
import { clampScroll, FOLLOW, INITIAL_VIEW, shownFile, type ViewState } from './task-view/task-view-state.js';
import {
  firstView,
  holdsView,
  placeView,
  showFile,
  shownTab,
  showView,
  tabHoldsView,
  taskViewTabs,
  withGateTab,
} from './task-view/task-view-tabs.js';
import { TaskView } from './task-view/task-view.js';
import { useTerminalInput } from './terminal/terminal-input.js';
import { type MouseModeControl, TerminalMouseMode } from './terminal/terminal-mouse-mode.js';
import { scrollWindow } from './text/scroll-window.js';
import { StyledLineText } from './text/styled-line.js';
import { span, type StyledLine } from './text/styled-text.js';
import { ThemeContext, themeFor } from './text/theme.js';
import { clipSpans } from './text/word-wrap.js';
import { type UiPreferencesStore, UNSAVED_UI_PREFERENCES } from './ui-preferences.js';
import { useArmedCancel } from './use-armed-cancel.js';
import { useBriefSends } from './use-brief-sends.js';
import { useSavedLayout } from './use-saved-layout.js';
import { useTaskDrafts } from './use-task-drafts.js';
import { useTaskViews } from './use-task-views.js';
import { buildDashboardFrame, buildViewFrame, selectedLinkOf, type ViewFrame, viewPane } from './view-frame.js';

export const POLL_MS = 1000;
/** Each read of the base branch's checks asks GitHub. */
const BASE_CHECKS_POLL_MS = 60_000;

export interface TuiAppProps {
  readonly app: FactoryAppApi;
  /** $VISUAL/$EDITOR value used for reply-editor, new and file. */
  readonly editor: string;
  /** The keys in effect: the defaults with the user's file merged in. */
  readonly keyBindings: KeyBindingSet;
  /** How text inputs take keys when the session starts. */
  readonly editMode: EditMode;
  readonly pollMs?: number;
  /** How often the base branch's checks are read; defaults to 60 s. */
  readonly baseChecksPollMs?: number;
  readonly clipboard?: Clipboard;
  readonly linkOpener: LinkOpener;
  /** Defaults to suspending Ink around a spawnSync. */
  readonly handoff?: TerminalHandoff;
  /** SGR mouse reporting switch; defaults to one that writes nothing. */
  readonly mouse?: MouseModeControl;
  /** Ids the queue started just before launch; named on the first status line. */
  readonly startedFromQueue?: readonly string[];
  /** URL of the live dashboard server (`fac web` or a TUI), read on every poll; undefined when none runs. */
  readonly dashboardUrl: () => string | undefined;
  /** Home directory, shown as ~ in the repo path; undefined shows the path in full. */
  readonly home?: string;
  /** Where the dashboard split ratio is loaded from and saved to; defaults to a store that keeps nothing. */
  readonly preferences?: UiPreferencesStore;
  /** Where the layout of the dashboard and the task view comes from, read on every poll; defaults to DEFAULT_LAYOUT_SOURCE. */
  readonly layouts?: LayoutSource;
  /** Changes the saved layout from a request in plain words. */
  readonly layoutAgent: LayoutRequester;
  /** Undoes a change of the saved layout and restores the default. */
  readonly layoutChanges: Pick<LayoutStore, 'reset' | 'undo'>;
  /** The clock behind time in stage; defaults to the system clock. */
  readonly env?: RuntimeEnv;
  /** Disarms a cancel that got no second press and delays the read of the changes; defaults to real timers. */
  readonly timers?: TimerScheduler;
  /** How the Stage times card draws the timeline; defaults to bars. */
  readonly stageTimelineView?: StageTimelineView;
  /** Rows below App that its parent draws; defaults to 0. */
  readonly reservedRows?: number;
}

interface StatusLine {
  text: string;
  error: boolean;
}

const EDIT_MODE_NOTICES: Record<EditMode, string> = {
  vim: 'Edit mode: vim.',
  emacs: 'Edit mode: emacs (plain typing).',
};

const LIST_SCREEN: Screen = { kind: 'list' };
const NO_LOG_NOTICE = 'The layout has no Log view.';
const NO_TIMING_NOTICE = 'The layout has no Timing view.';
const NO_DIVIDER_NOTICE = 'Widen the terminal to move the divider.';

function detailHiddenNotice(rowsForDetail: number): string {
  return `Make the terminal at least ${rowsForDetail} rows tall to show the detail pane.`;
}

function selectionAfterMove(visible: readonly TaskViewData[], selected: TaskViewData | undefined, delta: number) {
  const index = selected === undefined ? 0 : visible.indexOf(selected);

  return visible[clampIndex(index + delta, visible.length)]?.task.id;
}

function launchStatus(startedFromQueue: readonly string[]): string {
  if (startedFromQueue.length === 0) {
    return '';
  }

  return `Started ${startedFromQueue.join(', ')} from the queue.`;
}

/** What differs between the message input of the Chat tab and the one under the gate questions. */
type MessageInputPlace = Pick<
  ChatInputProps,
  'accent' | 'focused' | 'focusKey' | 'height' | 'onSubmit' | 'scope' | 'width'
>;

/** What has the keys while the dashboard shows. */
type DashboardScope = Extract<KeyScope, 'dashboard' | 'gate' | 'gate-input' | 'gate-talk' | 'prompt' | 'prompt-lost'>;

interface DashboardFocus {
  readonly prompt: PromptFocus['kind'];
  /** The prompt takes text now. */
  readonly promptActive: boolean;
  readonly gate: GatePanelFocus;
  /** The message input under the gate questions has the keys. */
  readonly talkActive: boolean;
}

const GATE_SCOPES: Readonly<Record<GatePanelFocus, DashboardScope>> = {
  none: 'dashboard',
  options: 'gate',
  typing: 'gate-input',
};

function dashboardScope({ prompt, promptActive, gate, talkActive }: DashboardFocus): DashboardScope {
  if (prompt === 'lost') {
    return 'prompt-lost';
  }
  if (talkActive) {
    return 'gate-talk';
  }

  return promptActive ? 'prompt' : GATE_SCOPES[gate];
}

function taskViewScope(frame: ViewFrame, gate: GatePanelFocus): KeyScope {
  return gate === 'typing' ? GATE_SCOPES.typing : viewKeyScope(frame.shown);
}

function keyScopeOf(mode: Mode, frame: ViewFrame | undefined, focus: DashboardFocus): KeyScope {
  if (mode.kind === 'confirm') {
    return confirmPrompt(mode.pending).scope;
  }
  if (mode.kind === 'help') {
    return 'help';
  }
  if (mode.kind === 'graph') {
    return 'graph';
  }
  if (mode.kind === 'decisions') {
    return 'decisions';
  }
  if (mode.kind === 'feature-prompt') {
    return mode.scope;
  }
  if (mode.kind === 'new-task') {
    return 'new-task-text';
  }

  return frame === undefined ? dashboardScope(focus) : taskViewScope(frame, focus.gate);
}

/** The prompt takes the keys when the selection moves onto a task that is stopped and waits for words. */
function focusesPromptOnSelect(view: TaskViewData | undefined): boolean {
  return view !== undefined && isStopped(view.task.status);
}

function confirmLine(pending: PendingConfirm, keys: KeyBindingSet, width: number): StyledLine {
  const { scope, question } = confirmPrompt(pending);
  const choices = keys.firstKeys(['confirm-yes', 'confirm-no'], scope);
  const text = choices === undefined ? question : `${question} ${choices}`;

  return { spans: clipSpans([span(text, 'yellow', { bold: true })], width) };
}

const STAGE_BARS: StageTimelineView = new StageBarsView();
const SILENT_MOUSE: MouseModeControl = new TerminalMouseMode(() => undefined);

export function App({
  app,
  editor,
  keyBindings,
  editMode: initialEditMode,
  pollMs = POLL_MS,
  baseChecksPollMs = BASE_CHECKS_POLL_MS,
  clipboard = pbcopyClipboard,
  linkOpener,
  handoff,
  mouse = SILENT_MOUSE,
  startedFromQueue = [],
  dashboardUrl,
  home,
  preferences = UNSAVED_UI_PREFERENCES,
  layouts = DEFAULT_LAYOUT_SOURCE,
  layoutAgent,
  layoutChanges,
  env = systemEnv,
  timers = systemTimerScheduler,
  stageTimelineView = STAGE_BARS,
  reservedRows = 0,
}: TuiAppProps) {
  const { exit, suspendTerminal } = useApp();
  const windowSize = useWindowSize();

  const size = useMemo(
    () => ({ columns: windowSize.columns, rows: Math.max(1, windowSize.rows - reservedRows) }),
    [windowSize.columns, windowSize.rows, reservedRows]
  );

  const [status, setStatus] = useState<StatusLine>({ text: launchStatus(startedFromQueue), error: false });

  const notify = useCallback((text: string) => {
    setStatus({ text, error: false });
  }, []);

  const notifyError = useCallback((text: string) => {
    setStatus({ text, error: true });
  }, []);

  const { views, tick, refresh } = useTaskViews(app, pollMs, notifyError);

  const layoutRequest = useLayoutRequest({
    agent: layoutAgent,
    newTaskKey: keyBindings.firstKey('new', 'dashboard'),
    report: { notify, notifyError },
    refresh,
  });

  const baseFailure = useBaseBranchFailure(app, baseChecksPollMs);
  const [showAll, setShowAll] = useState(false);
  const [search, setSearch] = useState('');
  const [knownViews, setKnownViews] = useState(views);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [fileCursor, setFileCursor] = useState(0);
  const [appMode, setMode] = useState<AppMode>({ kind: 'browse' });
  const stagePicker = useStagePicker();
  const mode: Mode = stagePicker.prompt ?? appMode;
  const [screen, setScreen] = useState<Screen>(LIST_SCREEN);
  const [viewState, setViewState] = useState<ViewState>(INITIAL_VIEW);
  const [mouseOn, setMouseOn] = useState(app.config.workflow.tui.mouse);
  const theme = useMemo(() => themeFor(app.config.workflow.tui.palette), [app]);
  const [editMode, setEditMode] = useState(initialEditMode);
  const [storedFormDraft, setFormDraft] = useState<LineEditorState>(EMPTY_EDITOR);
  const formDraft = draftForMode(editMode, storedFormDraft);
  const chatDrafts = useTaskDrafts();
  /** Names the task of the prompt, so that typed text never goes to another task's draft. */
  const [storedPrompt, setPromptFocus] = useState<PromptFocus>(NO_PROMPT);
  const promptDrafts = useTaskDrafts();
  const briefSends = useBriefSends(views, { chat: chatDrafts, prompt: promptDrafts });
  const [showInternals, setShowInternals] = useState(false);
  const [detailScroll, setDetailScroll] = useState<DetailScroll | undefined>();
  const [changesRefresh, setChangesRefresh] = useState(0);
  const cancel = useArmedCancel({ timers, notify });
  const chats = useMemo(() => new RunChatCache(app), [app]);
  const links = useMemo(() => new RunLogLinkScanner(app), [app]);

  useEffect(() => {
    mouse.setEnabled(mouseOn);
  }, [mouse, mouseOn]);

  const allRows = useMemo(() => dashboardRows(views, showAll), [views, showAll]);
  const taskList = useTaskList(views, { showAll, search });
  const { content } = taskList;
  const visible = useMemo(() => content.rows.map(row => row.view), [content]);
  // Every row of the flat list, so that neither a search nor the graph moves the divider.
  const runningLines = useMemo(() => runningListLines(allRows), [allRows]);

  const layout = useSavedLayout({ layouts, tick, onProblem: notifyError });

  const arranged = useDashboardLayout({
    layout,
    preferences,
    size,
    runningLines,
    reservedRows: baseFailure === undefined ? 0 : 1,
    onError: notifyError,
  });

  const dividerShown = screen.kind === 'list' && mode.kind === 'browse' && arranged.layout.divider !== undefined;
  const dropDivider = arranged.drop;

  useEffect(() => {
    if (!dividerShown) {
      dropDivider();
    }
  }, [dividerShown, dropDivider]);

  const graphTabs = useMemo((): Record<GraphTab, GraphTextLine[]> => {
    const { workflow, personas } = app.config;

    return {
      workflow: graphTextLines(buildWorkflowGraph({ workflow, personas })),
      files: fileFlowTextLines(buildFileFlow({ workflow, personas })),
    };
  }, [app]);

  const graphLines = mode.kind === 'graph' ? graphTabs[mode.tab] : graphTabs.workflow;
  const decisionsOpen = mode.kind === 'decisions';
  // eslint-disable-next-line react-hooks/exhaustive-deps -- each poll re-reads the inboxes
  const allDecisions = useMemo(() => (decisionsOpen ? app.allDecisions() : []), [app, decisionsOpen, tick]);
  const decisions = decisionsView(allDecisions, mode.kind === 'decisions' ? mode.taskId : undefined);
  const selected = selectedIn(content, selectedId);
  const viewed = screen.kind === 'view' ? views.find(view => view.task.id === screen.taskId) : undefined;
  const current = viewed ?? selected;
  const changes = useWorktreeChanges({ app, view: current, refresh: changesRefresh, timers, onError: notifyError });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- each poll re-reads files and logs
  const detail = useMemo(() => (current ? readTaskDetail(app, current) : EMPTY_DETAIL), [app, current, tick]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- each poll looks for a started or stopped dashboard server
  const webUrl = useMemo(() => dashboardUrl(), [dashboardUrl, tick]);
  const nextFile = detail.files[fileCursor % Math.max(detail.files.length, 1)];

  const boardLinks = useCallback(
    ({ taskId, gate }: GateTarget) =>
      gateBoardLinks(gate, name => localBoardUrl({ taskId, taskDir: app.paths.taskDir(taskId), name }, webUrl)),
    [app, webUrl]
  );

  const viewSources = useMemo(() => {
    if (viewed === undefined) {
      return undefined;
    }
    const viewAttention = readAttention(app, viewed, []);
    const target = gateTargetOf(viewed.task.id, viewAttention);
    const gateLinks = target === undefined ? [] : boardLinks(target);

    return {
      data: readTaskViewData({ app, chats, links, view: viewed, files: detail.files, boardLinks: gateLinks }),
      attention: viewAttention,
    };
  }, [app, chats, links, viewed, detail, boardLinks]);

  const onList = screen.kind === 'list';

  const paneSources = useMemo(
    () =>
      onList && selected !== undefined
        ? readDetailPane(app, { view: selected, files: detail.files, chats, links })
        : undefined,
    [app, onList, selected, detail, chats, links]
  );

  /** Why the task on screen needs the person. */
  const attention = viewSources?.attention ?? paneSources?.attention;

  /** The valid gate of the task the keys act on, on the dashboard or in the task view. */
  const gateTarget =
    current === undefined || attention === undefined ? undefined : gateTargetOf(current.task.id, attention);

  const atGate = gateTarget !== undefined;

  const tabs = useMemo(() => {
    const layoutTabs = taskViewTabs(layout);

    return atGate ? withGateTab(layoutTabs) : layoutTabs;
  }, [layout, atGate]);

  // Not stored, so that a view the next tree shows again is where it was.
  const placed = placeView(viewState, tabs);
  const placedTab = shownTab(tabs, placed);

  const filesTab = useFilesTab(app, {
    view: placedTab !== undefined && tabHoldsView(placedTab, 'files') ? viewed : undefined,
    pollMs,
    refresh: changesRefresh,
    worktree: changes,
    keyBindings,
    onError: notifyError,
  });

  const fileChatDraft = draftForMode(editMode, filesTab.draft);

  const dashboard = buildDashboardFrame({ layout: arranged.layout, content, selected });
  const detailShown = dashboard.layout.arrangement !== 'list-only';

  const gateTalk = useGateTalk(
    onList && detailShown && selected?.task.status === 'awaiting_gate'
      ? { taskId: selected.task.id, canTalk: selected.canTalk }
      : undefined
  );

  const talkShown = gateTalk.taskId !== undefined;
  const chatDraft = draftForMode(editMode, chatDrafts.of(viewed?.task.id ?? gateTalk.taskId));

  const conversation = useMemo(
    () =>
      talkShown && selected !== undefined
        ? conversationOf(selected, readConversation(app, { view: selected, chats })).blocks
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- each poll re-reads the inbox and the run logs
    [app, chats, selected, talkShown, tick]
  );

  const talkModel =
    conversation === undefined
      ? undefined
      : buildGateTalkPane({
          blocks: conversation,
          draft: chatDraft,
          scroll: gateTalk.scroll,
          detailRows: dashboard.layout.detailRows,
          width: dashboard.layout.detailWidth,
        });

  // Settled before the rest of this render, so that a gate raised by the same reload does not take the keys.
  const promptFocus = onList
    ? settledPromptFocus(storedPrompt, {
        selected,
        beforeReload: views === knownViews ? undefined : knownViews,
        detailShown,
      })
    : storedPrompt;

  if (promptFocus !== storedPrompt) {
    setPromptFocus(promptFocus);

    if (promptFocus.kind === 'lost') {
      notify(lostPromptNotice(promptFocus, keyBindings.firstKey('leave-prompt', 'prompt-lost')));
    }
  }

  const route = current === undefined ? undefined : promptRoute(current.task);

  const dashboardPromptFocused =
    onList && detailShown && promptFocus.kind === 'typing' && promptFocus.taskId === current?.task.id;

  const tabPromptFocused = viewed !== undefined && placed.tab === 'gate' && placed.focus === 'input';
  const promptActive = (dashboardPromptFocused || tabPromptFocused) && mode.kind === 'browse' && route !== undefined;
  const promptDraft = draftForMode(editMode, promptDrafts.of(current?.task.id));

  const gatePanels = useGatePanels({ selected: gateTarget, tasks: views });
  const listGateFocus = detailShown && !gateTalk.active ? gatePanels.focus : 'none';
  const gateFocus = viewed === undefined ? listGateFocus : gateTabFocus(placed, gatePanels.focus);
  const gateActive = gateFocus !== 'none';

  /** The gate after every key so far; for key handlers, never during render. */
  const shownGate = (): ShownGate | undefined =>
    gateTarget === undefined ? undefined : { target: gateTarget, state: gatePanels.latest(gateTarget) };

  // Typing ends when a click shows another tab, so that it does not go on when the gate tab returns.
  if (viewed !== undefined && !gateActive && gatePanels.focus !== 'none') {
    gatePanels.leave();
  }

  /**
   * Undefined while the gate panel or the message input has the keys, but for the gate tab's options, where the key
   * works. While the talk pane takes the message key, the key that replies does what the prompt's hint says.
   */
  const promptFocusKey = (): string | undefined => {
    if (viewed === undefined) {
      const listKey = keyBindings.firstKey(talkShown ? 'reply' : 'focus-prompt', 'dashboard');

      return gateActive || gateTalk.active ? undefined : listKey;
    }

    return gateFocus === 'options' ? keyBindings.firstKey('focus-prompt', 'gate-tab') : undefined;
  };

  /** What the detail pane and the gate tab share, so that both show one state. */
  const gatePaneInputs = {
    gateState: (target: GateTarget) => gatePanels.of(target),
    gateFocus,
    boardLinks,
    prompt: { draft: promptDraft, focused: promptActive, focusKey: promptFocusKey() },
    stored: detailScroll,
  };

  const frame =
    viewed === undefined || viewSources === undefined
      ? undefined
      : buildViewFrame({
          data: viewSources.data,
          detail,
          tabs,
          viewState: placed,
          size,
          files: filesTab.data,
          now: env.now(),
          timelineView: stageTimelineView,
          changes,
          drafts: { chat: chatDraft, files: fileChatDraft },
          gatePane: paneLayout =>
            buildGatePane({ ...gatePaneInputs, view: viewed, attention: viewSources.attention, layout: paneLayout }),
        });

  const approvalFileShown =
    mode.kind === 'confirm' &&
    mode.keyFile !== undefined &&
    frame !== undefined &&
    shownFile(frame.shown, detail.files) === mode.keyFile;

  const showsDashboard = frame === undefined && mode.kind !== 'help' && mode.kind !== 'graph';
  const baseWarning = showsDashboard ? baseFailure : undefined;
  const help = helpLayout(size);
  const helpBottom = clampScroll(FOLLOW, helpLines(help.width, keyBindings).length, help.viewport);
  const overlayLineCounts = { graph: graphLines.length, decisions: decisions.entries.length };
  const ownTextActive = gateFocus === 'typing' && mode.kind === 'browse';
  const talkFocused = gateTalk.active && mode.kind === 'browse';

  const scope = keyScopeOf(mode, frame, {
    prompt: promptFocus.kind,
    promptActive,
    gate: gateFocus,
    talkActive: gateTalk.active,
  });

  const shown = frame?.shown ?? placed;
  const inputFocused = frame !== undefined && shown.tab === 'chat' && shown.focus === 'input' && mode.kind === 'browse';

  const fileChatFocused =
    frame?.files !== undefined && shown.tab === 'files' && shown.focus === 'input' && mode.kind === 'browse';

  const searchingChanges = shown.changeSearch !== '';
  const severalPanes = frame !== undefined && frame.panes.length > 1;
  const formTextShown = mode.kind === 'new-task';

  const inserting = isInserting([
    { focused: inputFocused || talkFocused, draft: chatDraft },
    { focused: fileChatFocused, draft: fileChatDraft },
    { focused: promptActive, draft: promptDraft },
    { focused: formTextShown, draft: formDraft },
  ]);

  const launcher = { handoff: handoff ?? suspendingHandoff(suspendTerminal, mouse), editor };

  const changeShown = frame?.files === undefined ? undefined : frame.shown;

  if (viewed !== undefined && viewState.tab === 'gate' && viewed.task.status !== 'awaiting_gate') {
    // Stored once the gate closed, so that a later gate does not pull the person back to its tab.
    setViewState(placed);
  } else if (changeShown !== undefined) {
    // Remember the file and the hunk shown, so a reload that adds others before them keeps them selected.
    const remembered = rememberChange(viewState, { placed, shown: changeShown });
    if (remembered !== viewState) {
      setViewState(remembered);
    }
  }

  const detailPane =
    selected === undefined || paneSources === undefined
      ? undefined
      : buildDetailPane({
          view: selected,
          ...paneSources,
          ...gatePaneInputs,
          changeSize: changes?.kind === 'read' ? summarizeChanges(changes.changes) : undefined,
          now: env.now(),
          internals: showInternals ? { resumeCommand: detail.resumeCommand, files: detail.files, nextFile } : undefined,
          queue: content.rows.find(row => row.view === selected) ?? {},
          openKey: keyBindings.firstKey('open-view', 'dashboard'),
          layout:
            talkModel === undefined
              ? dashboard.layout
              : { detailWidth: dashboard.layout.detailWidth, detailRows: talkModel.layout.questionRows },
        });

  /** The pane with the gate questions on screen. */
  const pane = frame === undefined ? detailPane : frame.gate;

  const keepPromptInView = () => {
    setDetailScroll(pane === undefined ? undefined : detailScrollAt(pane.extent, 'prompt'));
  };

  const highlightedGateBlock = () => highlightedBlock(pane?.blocks ?? [], shownGate()?.state.highlight);

  const revealGateBlock = (block: OptionBlock | undefined) => {
    if (pane !== undefined && block !== undefined) {
      setDetailScroll(detailScrollAt(pane.extent, revealOption(block, pane.window)));
    }
  };

  const keyFileOf = (task: Pick<TaskState, 'kind' | 'stage'>) =>
    gateKeyFile(configForTask(app.config, task), task.stage);

  const waitingFor = (view: TaskViewData) => waitingLabel(view, keyFileOf(view.task));

  const scrollHelp = (delta: number) => {
    setMode(value =>
      value.kind === 'help'
        ? { ...value, scroll: clampScroll(value.scroll + delta, helpBottom + help.viewport, help.viewport) }
        : value
    );
  };

  const clampOverlayScroll = (scroll: number, lineCount: number) =>
    clampScroll(scroll, lineCount, overlayTextRows(help, lineCount));

  const scrollOverlay = (delta: number) => {
    setMode(value =>
      value.kind === 'graph' || value.kind === 'decisions'
        ? { ...value, scroll: clampOverlayScroll(value.scroll + delta, overlayLineCounts[value.kind]) }
        : value
    );
  };

  const navigate = (key: FocusKey) => {
    if (mode.kind === 'help') {
      scrollHelp(key === 'up' ? -1 : 1);

      return;
    }
    if (frame === undefined) {
      return;
    }
    if (mode.kind === 'confirm') {
      if (approvalFileShown) {
        setViewState(scrollText(frame.shown, key === 'up' ? -1 : 1, frame.focus));
      }

      return;
    }
    if (key === 'show-log' && !holdsView(tabs, 'log')) {
      notify(NO_LOG_NOTICE);

      return;
    }
    if (key === 'show-timing' && !holdsView(tabs, 'timing')) {
      notify(NO_TIMING_NOTICE);

      return;
    }
    const step = stepFocus(frame.shown, key, frame.focus);
    if (step.closeView) {
      setScreen(LIST_SCREEN);

      return;
    }
    setViewState(step.state);

    if (gateTabFocus(step.state, 'none') === 'options' && !gateActive) {
      revealGateBlock(highlightedGateBlock());
    }
  };

  const selectTask = (taskId: string | undefined) => {
    if (taskId !== undefined) {
      taskList.reveal(taskId);
    }
    setSelectedId(taskId);
    setFileCursor(0);
    const focusesPrompt = focusesPromptOnSelect(views.find(view => view.task.id === taskId));
    setPromptFocus(focusesPrompt ? typingInto(taskId) : NO_PROMPT);
    gatePanels.leave();
    gateTalk.leave();

    setDetailScroll(
      focusesPrompt && taskId !== undefined ? detailScrollAt({ taskId, gateKey: undefined }, 'prompt') : undefined
    );
  };

  if (views !== knownViews) {
    setKnownViews(views);

    const raised = raisedHiddenGate({
      before: knownViews,
      now: views,
      hiddenUnder: hiddenUnderIn(content),
    });

    // Elsewhere the collapsed row shows that a hidden task needs a person, and the keys stay where they are.
    if (raised !== undefined && onList && mode.kind === 'browse' && scope === 'dashboard') {
      selectTask(raised);
    }
  }

  /** Filters the list as the search is typed. The keys stay in the input, whatever task becomes selected. */
  const changeSearch = (text: string) => {
    const next = text.trim();
    const nextContent = taskList.contentFor(next);
    const nextId = keptSelection(nextContent, keptSelection(content, selectedId) ?? selectedId);
    setSearch(next);

    if (nextId === undefined) {
      return;
    }
    if (selectedIn(nextContent, nextId)?.task.id !== selected?.task.id) {
      setFileCursor(0);
      setDetailScroll(undefined);
    }
    setSelectedId(nextId);
  };

  /** The Timing tool calls while that tab is shown, else the Files changes while Files is on screen, else the task list. */
  const searchTarget = (): SearchTarget => {
    if (frame?.shown.tab === 'timing') {
      return 'timing';
    }

    return frame?.files === undefined ? 'tasks' : 'changes';
  };

  /** Filters the tool calls of the Timing tab as the search is typed; does nothing once the task view is gone. */
  const changeTimingSearch = (text: string) => {
    if (frame !== undefined) {
      setViewState({ ...frame.shown, timingSearch: text.trim(), scroll: 0 });
    }
  };

  /** Filters the changed files as the search is typed; does nothing once the task view is gone. */
  const changeFileSearch = (text: string) => {
    if (frame !== undefined) {
      setViewState(searchChanges(frame.shown, text));
    }
  };

  const focusGate = (target: GateTarget) => {
    if (!detailShown) {
      notify(detailHiddenNotice(dashboard.layout.rowsForDetail));

      return;
    }
    taskList.reveal(target.taskId);
    setSelectedId(target.taskId);
    setPromptFocus(NO_PROMPT);
    gatePanels.focusOn(target, 'options');
    revealGateBlock(highlightedGateBlock());
  };

  const stepGate = (delta: -1 | 1) => {
    if (gatePanels.latestFocus() === 'typing') {
      return;
    }
    const gate = shownGate();
    if (gate === undefined || pane === undefined) {
      return;
    }
    const { highlight } = gate.state;
    const step = stepGatePanel({ blocks: pane.blocks, highlight, window: pane.window, delta });
    gatePanels.update(gate.target, state => ({ ...state, highlight: step.highlight }));
    setDetailScroll(detailScrollAt(pane.extent, step.scroll));
  };

  const pickGateOption = () => {
    if (gatePanels.latestFocus() === 'typing') {
      return;
    }
    const block = highlightedGateBlock();
    if (gateTarget === undefined || pane === undefined || block === undefined) {
      return;
    }
    if (!isLabelInView(block, pane.window)) {
      revealGateBlock(block);

      return;
    }
    const picked = gatePanels.update(gateTarget, state => pickHighlighted(gateTarget.gate, state));

    if (highlightsOther(gateTarget.gate, picked)) {
      gatePanels.focusOn(gateTarget, 'typing');
    }
  };

  const refreshChanges = () => {
    setChangesRefresh(value => value + 1);
  };

  const showNewTaskForm = (form: NewTaskForm) => {
    setMode({ kind: 'new-task', form });
  };

  const controls: TuiControls = {
    notify,
    notifyError,
    clearStatus: () => {
      if (!cancel.abort()) {
        notify('');
      }
    },
    askReply: taskId => {
      setMode({ kind: 'line', taskId });
    },
    focusChat: () => {
      if (frame !== undefined) {
        setViewState(showView(frame.shown, tabs, { view: 'chat', scroll: FOLLOW }));
      }
    },
    moveSelection: delta => {
      const nextId = selectionAfterMove(visible, selected, delta);
      if (nextId !== selected?.task.id) {
        selectTask(nextId);
      }
    },
    select: taskId => {
      if (taskId === selected?.task.id) {
        setSelectedId(taskId);
      } else {
        selectTask(taskId);
      }
    },
    openView: () => {
      if (selected === undefined) {
        return;
      }
      setScreen({ kind: 'view', taskId: selected.task.id });
      setViewState(firstView(tabs));
      filesTab.clearReport();
      setFileCursor(0);
      refreshChanges();
    },
    navigate,
    toggleMouse: () => {
      setMouseOn(!mouseOn);
      arranged.drop();
      notify(mouseOn ? 'Mouse off: drag to select text.' : 'Mouse on.');
    },
    toggleEditMode: () => {
      const next = editMode === 'vim' ? 'emacs' : 'vim';
      setEditMode(next);
      notify(EDIT_MODE_NOTICES[next]);
    },
    closeHelp: () => {
      setMode({ kind: 'browse' });
    },
    openApproval: pending => {
      const task = views.find(view => view.task.id === pending.taskId)?.task;
      const keyFile = task === undefined ? undefined : keyFileOf(task);
      setMode({ kind: 'confirm', pending, keyFile, returnTo: screen });
      setScreen({ kind: 'view', taskId: pending.taskId });
      setViewState(showFile(frame?.shown ?? firstView(tabs), tabs, { names: detail.files, name: keyFile }));
      if (frame === undefined) {
        refreshChanges();
      }
    },
    openConfirm: pending => {
      setMode({ kind: 'confirm', pending, keyFile: undefined, returnTo: screen });
    },
    closeConfirm: () => {
      if (mode.kind === 'confirm') {
        setScreen(mode.returnTo);
      }
      setMode({ kind: 'browse' });
    },
    toggleTaskGraph: taskList.toggleMode,
    cycleTaskSort: taskList.cycleSort,
    toggleFold: taskList.toggleFold,
    toggleAllFolds: taskList.toggleAllFolds,
    toggleFolder: path => {
      if (frame !== undefined) {
        setViewState(toggleFolder(frame.shown, path));
      }
    },
    toggleAll: () => {
      setShowAll(value => !value);
    },
    openSearch: () => {
      setPromptFocus(NO_PROMPT);
      setMode({ kind: 'search', target: searchTarget() });
    },
    clearSearch: () => {
      if (search.length > 0) {
        changeSearch('');
      }
    },
    showHelp: () => {
      setMode({ kind: 'help', scroll: 0 });
    },
    showGraph: () => {
      setMode({ kind: 'graph', tab: 'workflow', scroll: 0 });
    },
    scrollGraph: scrollOverlay,
    switchGraphTab: () => {
      setMode(value => (value.kind === 'graph' ? { kind: 'graph', tab: nextGraphTab(value.tab), scroll: 0 } : value));
    },
    closeGraph: () => {
      setMode({ kind: 'browse' });
    },
    showDecisions: () => {
      setMode({ kind: 'decisions', taskId: undefined, scroll: 0 });
    },
    scrollDecisions: scrollOverlay,
    cycleDecisionsFilter: delta => {
      setMode({ kind: 'decisions', taskId: nextDecisionsFilter(decisions, delta), scroll: 0 });
    },
    closeDecisions: () => {
      setMode({ kind: 'browse' });
    },
    quit: () => {
      exit();
    },
    advanceFile: () => {
      setFileCursor(value => value + 1);
    },
    nudgeSplit: direction => {
      if (!detailShown) {
        notify(detailHiddenNotice(dashboard.layout.rowsForDetail));

        return;
      }
      if (dashboard.layout.divider === undefined) {
        notify(NO_DIVIDER_NOTICE);

        return;
      }
      arranged.nudge(direction);
    },
    resetSplit: arranged.reset,
    focusPrompt: () => {
      if (frame !== undefined) {
        setViewState({ ...frame.shown, focus: 'input' });
        keepPromptInView();

        return;
      }
      if (!detailShown) {
        notify(detailHiddenNotice(dashboard.layout.rowsForDetail));

        return;
      }
      // Pinned, so that a reload that reorders the list does not select another task.
      setSelectedId(selected?.task.id);
      setPromptFocus(typingInto(selected?.task.id));
      keepPromptInView();
    },
    leavePrompt: () => {
      setPromptFocus(NO_PROMPT);
    },
    focusGate,
    leaveGate: () => {
      gatePanels.leave();
    },
    stepGate,
    pickGateOption,
    finishGateText: () => {
      if (gateTarget !== undefined) {
        gatePanels.focusOn(gateTarget, 'options');
      }
    },
    closeGate: taskId => {
      gatePanels.drop(taskId);
      gatePanels.leave();
      setViewState(state => (state.tab === 'gate' ? { ...state, focus: 'tabs' } : state));
    },
    toggleInternals: () => {
      setShowInternals(value => !value);
    },
    refreshChanges,
    moveHunk: delta => {
      if (frame !== undefined) {
        setViewState(moveHunk(frame.shown, delta, frame.focus));
      }
    },
    showMoreDiff: () => {
      const file = frame?.files?.diff.file;
      const diff = frame && viewPane(frame, 'files');
      if (frame !== undefined && diff !== undefined && file !== undefined) {
        setViewState(showMoreDiff({ ...frame.shown, scroll: diff.scroll }, file));
      }
    },
    focusFileChat: () => {
      const diff = frame && viewPane(frame, 'files');
      if (frame?.files?.diff.file === undefined || diff === undefined) {
        notify('No file selected.');

        return;
      }
      const viewport = diff.layout.files.diffViewportUnderInput;
      setViewState(openFileChat(frame.shown, { ...frame.focus, viewport }));
    },
    openNewTask: () => {
      setPromptFocus(NO_PROMPT);
      const form = openForm(layoutRequest.takeTaskTitle());
      setFormDraft({ text: form.initialText ?? '' });
      showNewTaskForm(form);
    },
    closeNewTask: () => {
      setMode({ kind: 'browse' });
    },
    toggleNewTaskBrainstorm: () => {
      setMode(current =>
        current.kind === 'new-task' ? { ...current, form: toggleBrainstorm(current.form) } : current
      );
    },
    armCancel: cancel.arm,
    disarmCancel: cancel.disarm,
  };

  const gateBoards = (gate: ShownGate | undefined): GateBoardsControl => ({
    links: gate === undefined ? [] : boardLinks(gate.target),
    highlightedBoard: gateActive && gate !== undefined ? highlightedBoard(gate.target.gate, gate.state) : undefined,
    open: url => {
      linkOpener.open(url);
    },
  });

  const scrollConversation = (delta: number) => {
    if (talkModel !== undefined) {
      gateTalk.scrollTo(conversationScroll(talkModel.window, delta));
    }
  };

  const gateTalkControl: GateTalkControl = {
    shown: talkShown,
    noAgent: detailShown && !talkShown,
    focus: () => {
      if (!detailShown) {
        notify(detailHiddenNotice(dashboard.layout.rowsForDetail));

        return;
      }
      if (selected === undefined) {
        return;
      }
      const { id } = selected.task;
      taskList.reveal(id);
      setSelectedId(id);
      setPromptFocus(NO_PROMPT);
      gateTalk.focus(id);
    },
    scrollBy: scrollConversation,
    leave: () => {
      gateTalk.leave();
    },
  };

  const runAction = (action: DispatchedAction) => {
    const gate = shownGate();

    const handlers = keyActionHandlers({
      app,
      selected: current,
      nextFile,
      pendingConfirm: mode.kind === 'confirm' ? mode.pending : undefined,
      armedCancel: cancel.armed,
      searching: search.length > 0,
      changeTree: { folder: frame?.shown.changeFolder, searching: searchingChanges },
      taskGraphShown: taskList.mode === 'graph',
      selectedFoldable: selected !== undefined && content.mode === 'graph' && content.graph.folds.has(selected.task.id),
      firstKey: (named, at = scope) => keyBindings.firstKey(named, at),
      selectedLink: selectedLinkOf(frame),
      gate,
      launcher,
      clipboard,
      linkOpener,
      controls,
      stagePicker,
      gateBoards: gateBoards(gate),
      gateTalk: gateTalkControl,
      layoutRequest: {
        ...layoutRequest,
        openInput: () => {
          setMode({ kind: 'layout-request' });
        },
        layouts: layoutChanges,
        refresh,
      },
    });

    // Run the handler inside the key event: Ink gives state set there sync priority, which commits before
    // the next stdin read. State set from a later microtask waits for a Scheduler task, and a key read
    // before that task runs sees the old state.
    new Promise<void>(resolve => {
      resolve(handlers[action]());
    })
      .catch((error: unknown) => {
        notifyError(errorMessage(error));
      })
      .finally(() => {
        if (changesTasks(action)) {
          refresh();
        }
      });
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
    const command = routeMouse(event, {
      mode: mode.kind,
      frame,
      dashboard,
      visible,
      dragging: arranged.isGrabbed(),
      approvalFileShown,
    });

    switch (command.kind) {
      case 'scroll-help':
        scrollHelp(command.delta);

        return;
      case 'close-help':
        setMode({ kind: 'browse' });

        return;
      case 'scroll-overlay':
        scrollOverlay(command.delta);

        return;
      case 'move-selection':
        controls.moveSelection(command.delta);

        return;
      case 'scroll-detail':
        if (talkModel !== undefined && talkModel.lines.length > 0 && command.row >= talkModel.layout.questionRows) {
          scrollConversation(command.delta);
        } else if (pane !== undefined) {
          setDetailScroll(stored => scrollDetailBy(stored, pane.extent, command.delta));
        }

        return;
      case 'select-task':
        selectTask(command.taskId);

        return;
      case 'toggle-fold':
        taskList.toggleFold(command.taskId);

        return;
      case 'view':
        setViewState(command.state);
        if (command.openUrl !== undefined) {
          openLink(command.openUrl);
        }

        return;
      case 'divider-grab':
        arranged.grab(command);

        return;
      case 'divider-move':
        arranged.moveTo(command);

        return;
      case 'divider-drop':
        arranged.drop();

        return;
      case 'none':
        return;
    }
  };

  /** While a cancel is armed or being checked, any key but the cancel key aborts it and does nothing else. */
  const onKey = (input: string, key: Key) => {
    if (scope === 'files' || scope === 'diff') {
      filesTab.clearReport();
    }
    const action = keyBindings.resolve(input, key, scope);
    if (action !== 'cancel-task' && cancel.abort()) {
      return;
    }
    if (action !== undefined && isDispatchedAction(action)) {
      runAction(action);
    }
  };

  const lineInputShown = mode.kind === 'line' || mode.kind === 'search' || mode.kind === 'layout-request';

  useTerminalInput(
    { onKey, onMouse },
    {
      isActive:
        !lineInputShown &&
        !inputFocused &&
        !talkFocused &&
        !fileChatFocused &&
        !promptActive &&
        !ownTextActive &&
        !formTextShown,
      mouseActive: !lineInputShown && mode.kind !== 'new-task' && mouseOn,
    }
  );

  const sendFromPrompt = (text: string): boolean => {
    if (current === undefined || route === undefined) {
      return false;
    }
    try {
      notify(sendPrompt(app, { taskId: current.task.id, route, text }));
      setPromptFocus(NO_PROMPT);
      briefSends.remember(current.task, { input: 'prompt', text });

      if (frame !== undefined) {
        setViewState({ ...frame.shown, focus: 'panel' });
      }

      return true;
    } catch (error) {
      notifyError(errorMessage(error));

      return false;
    } finally {
      refresh();
    }
  };

  useLineInputKeys({
    keyBindings,
    scope: frame === undefined ? 'prompt' : 'gate-tab-prompt',
    sendAction: 'send-prompt',
    ...(frame === undefined ? { emptySendAction: 'open-view' as const } : {}),
    active: promptActive,
    draft: promptDraft,
    onDraftChange: draft => {
      promptDrafts.set(current?.task.id, draft);
      keepPromptInView();
    },
    onSubmit: sendFromPrompt,
    onKeyAction: runAction,
  });

  useLineInputKeys({
    keyBindings,
    scope: 'gate-input',
    active: ownTextActive,
    draft: gateTarget === undefined ? EMPTY_EDITOR : highlightedOwnText(gatePanels.of(gateTarget)),
    onDraftChange: draft => {
      if (gateTarget === undefined) {
        return;
      }
      gatePanels.update(gateTarget, state => typeOwnText(gateTarget.gate, state, draft));
      revealGateBlock(highlightedGateBlock());
    },
    onKeyAction: runAction,
  });

  const cancelLine = () => {
    setMode({ kind: 'browse' });
    notify('Cancelled.');
  };

  const submit = (text: string) => {
    if (mode.kind !== 'line') {
      return;
    }
    setMode({ kind: 'browse' });
    if (text.length === 0) {
      notify('Cancelled (empty).');

      return;
    }
    reportSent({ notify, notifyError }, () => replyToGate(app, { taskId: mode.taskId, text }));
    refresh();
  };

  const submitLayoutRequest = (text: string) => {
    setMode({ kind: 'browse' });
    if (text.length === 0) {
      notify('Cancelled (empty).');

      return;
    }
    layoutRequest.send(text, keyBindings.firstKey('undo-layout', scope));
  };

  const sendFromChat = (task: TaskState, text: string): boolean => {
    const sent = reportSent({ notify, notifyError }, () => sayToAgent(app, { taskId: task.id, text }));
    if (sent) {
      briefSends.remember(task, { input: 'chat', text });
    }
    refresh();

    return sent;
  };

  /** The input for messages to the agent of `view`, on its Chat tab or under its gate questions. */
  const messageInput = (view: TaskViewData, place: MessageInputPlace): ReactNode => (
    <ChatInput
      {...place}
      persona={messageRecipients(configForTask(app.config, view.task), view)}
      updatesBrief={promptRoute(view.task) === 'brief'}
      draft={chatDraft}
      onDraftChange={draft => {
        chatDrafts.set(view.task.id, draft);
      }}
      onKeyAction={runAction}
    />
  );

  const chatInput = (): ReactNode => {
    const chat = frame && viewPane(frame, 'chat');
    if (frame === undefined || chat === undefined || viewed === undefined) {
      return null;
    }
    const box = taskViewPaneBoxes(chat.layout).chatInput;

    const focusKey = severalPanes
      ? keyBindings.firstKey('talk', viewKeyScope(frame.shown))
      : keyBindings.firstKey('nav-down', 'tabs');

    return messageInput(viewed, {
      scope: 'input',
      focused: inputFocused,
      accent: !severalPanes || chat.state.focus === 'input',
      focusKey,
      onSubmit: text => sendFromChat(viewed.task, text),
      width: box.width,
      height: box.height,
    });
  };

  const detailTalk = (): ReactNode => {
    if (talkModel === undefined || selected === undefined) {
      return null;
    }
    const width = dashboard.layout.detailWidth;

    const input = messageInput(selected, {
      scope: 'gate-talk',
      focused: talkFocused,
      accent: gateTalk.active,
      focusKey: keyBindings.firstKey('focus-prompt', scope) ?? keyBindings.firstKey('gate-talk-focus', scope),
      onSubmit: text => {
        const sent = sendFromChat(selected.task, text);
        if (sent) {
          gateTalk.scrollTo(FOLLOW);
        }

        return sent;
      },
      width,
      height: talkModel.layout.inputRows,
    });

    return <GateTalkPane model={talkModel} width={width} input={input} />;
  };

  const fileChatInput = (): ReactNode => {
    const diff = frame?.files?.diff;
    const input = frame && viewPane(frame, 'files')?.layout.files.input;
    if (viewed === undefined || diff?.file === undefined || input === undefined) {
      return null;
    }
    const about = { file: diff.file, hunk: diff.hunk };

    return (
      <FileChatInput
        task={viewed.task}
        {...about}
        focused={fileChatFocused}
        persona={messageRecipients(configForTask(app.config, viewed.task), viewed)}
        draft={fileChatDraft}
        onDraftChange={filesTab.setDraft}
        onSubmit={text => {
          const sent = filesTab.send(about, text);
          refresh();

          return sent;
        }}
        onKeyAction={runAction}
        width={input.width}
        height={input.height}
      />
    );
  };

  /** Returns false when `newTask` throws, so the form stays open with the error and the draft for a retry. */
  const createNewTask = (text: string): boolean => {
    const form = appMode.kind === 'new-task' ? appMode.form : {};
    const input = formInput(text, form);
    try {
      const result = app.newTask(input);
      setMode({ kind: 'browse' });
      controls.clearSearch();
      controls.select(result.task.id);
      notify(newTaskConfirmation(input, result, keyBindings.firstKey('pause', 'dashboard')));
    } catch (error) {
      showNewTaskForm(failedForm(form, errorMessage(error)));
      refresh();

      return false;
    }

    refresh();

    return true;
  };

  const newTaskCard = (): ReactNode => (
    <NewTaskCard
      layout={help}
      draft={formDraft}
      onDraftChange={setFormDraft}
      onSubmit={createNewTask}
      onBlank={() => {
        setFormDraft(EMPTY_EDITOR);
        showNewTaskForm(blankForm(appMode.kind === 'new-task' ? appMode.form : {}));
      }}
      onKeyAction={runAction}
    />
  );

  const searchOf = (target: SearchTarget) => {
    switch (target) {
      case 'changes':
        return { initialText: shown.changeSearch, onChange: changeFileSearch };
      case 'timing':
        return { initialText: shown.timingSearch, onChange: changeTimingSearch };
      case 'tasks':
        return { initialText: search, onChange: changeSearch };
    }
  };

  const statusContent = (): ReactNode => {
    if (mode.kind === 'confirm') {
      return <StyledLineText line={confirmLine(mode.pending, keyBindings, size.columns)} />;
    }
    if (mode.kind === 'feature-prompt') {
      return <StyledLineText line={mode.line(size.columns)} />;
    }
    if (mode.kind === 'new-task') {
      const { text, error } = formStatus(mode.form, keyBindings);

      return <StatusText text={text} error={error} width={size.columns} />;
    }
    if (mode.kind === 'line') {
      return (
        <LineInput
          prompt={`Reply to ${mode.taskId}:`}
          onSubmit={submit}
          onCancel={cancelLine}
          width={size.columns}
          editMode={editMode}
        />
      );
    }
    if (mode.kind === 'layout-request') {
      return (
        <LineInput
          prompt="Change the layout:"
          onSubmit={submitLayoutRequest}
          onCancel={cancelLine}
          width={size.columns}
          editMode={editMode}
        />
      );
    }
    if (mode.kind === 'search') {
      return (
        <SearchInput
          {...searchOf(mode.target)}
          onClose={() => {
            setMode({ kind: 'browse' });
          }}
          width={size.columns}
        />
      );
    }
    if (status.text === '' && layoutRequest.working) {
      const text = workingText(keyBindings.firstKey('ask-layout', scope));

      return <StatusText text={text} error={false} width={size.columns} />;
    }

    return <StatusText text={status.text} error={status.error} width={size.columns} />;
  };

  const body = (): ReactNode => {
    if (mode.kind === 'new-task') {
      return newTaskCard();
    }
    if (mode.kind === 'help') {
      return <HelpOverlay layout={help} scroll={Math.min(mode.scroll, helpBottom)} />;
    }
    if (mode.kind === 'graph') {
      return (
        <GraphOverlay
          tab={mode.tab}
          lines={graphLines}
          layout={help}
          scroll={clampOverlayScroll(mode.scroll, overlayLineCounts.graph)}
        />
      );
    }
    if (mode.kind === 'decisions') {
      return (
        <DecisionsOverlay
          view={decisions}
          layout={help}
          scroll={clampOverlayScroll(mode.scroll, overlayLineCounts.decisions)}
        />
      );
    }
    if (frame !== undefined) {
      return (
        <TaskView
          frame={frame}
          fileNames={detail.files}
          readerFocused={approvalFileShown}
          chatInput={chatInput()}
          fileChatInput={fileChatInput()}
        />
      );
    }

    return (
      <Dashboard
        content={content}
        selected={selected}
        showAll={showAll}
        sort={taskList.sort}
        search={search}
        waitingFor={waitingFor}
        detailLines={pane?.lines ?? []}
        detailWindow={pane?.window ?? scrollWindow({ lineCount: 0, rows: dashboard.layout.detailRows, scroll: 0 })}
        detailTalk={detailTalk()}
        detailFocused={promptActive || gateActive || gateTalk.active}
        layout={dashboard.layout}
        dividerActive={arranged.dragging}
        webUrl={webUrl}
        repoRoot={app.paths.repoRoot}
        home={home}
      />
    );
  };

  const clearsSearch = (scope === 'files' && searchingChanges) || (scope === 'timing' && shown.timingSearch !== '');

  return (
    <KeyBindingsProvider keyBindings={keyBindings}>
      <ThemeContext.Provider value={theme}>
        <Box flexDirection="column" height={size.rows} overflow="hidden">
          {body()}
          {baseWarning !== undefined && <BaseBranchWarning failure={baseWarning} width={size.columns} />}
          <StatusRow width={size.columns}>{statusContent()}</StatusRow>
          <KeyFooter
            scope={scope}
            inputEmpty={promptActive && isEmptyDraft(promptDraft)}
            pauseEffect={pauseKeyFooterEffect(current)}
            labels={{ ...promptLabels(route), ...(clearsSearch ? { 'nav-back': 'clear search' } : {}) }}
            {...gateFooter({
              mode: mode.kind,
              scope,
              target: gateTarget,
              tab: frame?.shown.tab,
              talkShown,
              keyBindings,
            })}
            width={size.columns}
            inserting={inserting}
          />
        </Box>
      </ThemeContext.Provider>
    </KeyBindingsProvider>
  );
}
