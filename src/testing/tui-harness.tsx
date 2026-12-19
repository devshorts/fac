import type { ReactElement } from 'react';

import { render } from 'ink-testing-library';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { FactoryConfig } from '../config/schema.js';
import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { TerminalHandoff } from '../tui/editor-launch.js';
import type { UiLayout } from '../tui/layout/layout-schema.js';

import { FactoryPaths } from '../paths/factory-paths.js';
import { UserConfigPaths } from '../paths/user-config-paths.js';
import { App, type TuiAppProps } from '../tui/app.js';
import { DEFAULT_KEY_BINDINGS } from '../tui/key-binding-set.js';
import { LayoutAgent } from '../tui/layout/agent/layout-agent.js';
import { DEFAULT_LAYOUT } from '../tui/layout/default-layout.js';
import { openLayoutFiles } from '../tui/layout/layout-files.js';
import { fixedLayoutSource } from '../tui/layout/layout-source.js';
import { LayoutStore } from '../tui/layout/layout-store.js';
import { type Box, STATUS_ROWS, type TerminalSize } from '../tui/screen-layout.js';
import { GATE_TAB_LABEL, type SingleView } from '../tui/task-view/task-view-state.js';
import {
  tabHoldsView,
  tabStripCells,
  type TaskViewTabs,
  taskViewTabs,
  withGateTab,
} from '../tui/task-view/task-view-tabs.js';
import { TerminalMouseMode } from '../tui/terminal/terminal-mouse-mode.js';
import { themeFor } from '../tui/text/theme.js';
import { FileUiPreferences } from '../tui/ui-preferences.js';
import { AnsiFrame, type CellStyle } from './ansi-frame.js';
import { FakeFactoryApp, type LoggedRunRecord, tuiTestConfig } from './fake-factory-app.js';
import { SettableClockEnv } from './settable-clock-env.js';

export const KEYS = {
  up: '\u001B[A',
  down: '\u001B[B',
  right: '\u001B[C',
  left: '\u001B[D',
  enter: '\r',
  tab: '\t',
  shiftTab: '\u001B[Z',
  esc: '\u001B',
} as const;

/** One agent turn in a fake-runner log: text, or a tool call. */
/** SGR button codes the harness writes: left press or release, motion with left held, wheel up and down. */
export type SgrCode = 0 | 32 | 64 | 65;

/** One SGR mouse report at 0-based (x, y); final is M for a press or motion and m for a release. */
export function sgrReport(code: SgrCode, point: { x: number; y: number }, final: 'M' | 'm'): string {
  return `\u001B[<${code};${point.x + 1};${point.y + 1}${final}`;
}

export type RunTurn = string | { readonly tool: string };

const DEFAULT_SIZE: TerminalSize = { columns: 100, rows: 40 };
const SETTLE_MS = 50;
const POLL_MS = 10;
const WAIT_TIMEOUT_MS = 2000;
/** The tail of the r/t line's LineInput hint. */
const LINE_INPUT_HINT = 'esc to cancel)';
/** The tail of the search input's hint. */
const SEARCH_HINT = 'esc to clear)';
const NEW_TASK_TEXT_FOOTER = 'enter create  ctrl+b brainstorm first  esc cancel';
const CHAT_INPUT_FOOTER = 'esc leave input';
const PROMPT_FOOTER = 'esc leave prompt';
const OWN_ANSWER_FOOTER = 'enter/esc done';
const VIM_INSERT = '-- INSERT --';

/** One of these is on screen whenever typed text goes to an input. */
const TEXT_ENTRY_MARKERS = [
  LINE_INPUT_HINT,
  SEARCH_HINT,
  NEW_TASK_TEXT_FOOTER,
  CHAT_INPUT_FOOTER,
  PROMPT_FOOTER,
  OWN_ANSWER_FOOTER,
  VIM_INSERT,
];

/** The rule under the tab strip. */
const TAB_STRIP_RULE = /^\u2500+$/;
/** A task-list row: the border, a space, the three-column gutter or the tree lines, mark and fold marker, then the id. The list may be right of the detail. */
const TASK_ROW = /(│ [ !\d\u251c\u2514\u2502\u2500\u2026\u25cf\u25d0\u25cb\u2713\u2717\u25be\u25b8]+?)(T-\d{3}) /g;

export interface TuiHarnessOptions {
  readonly size?: Partial<TerminalSize>;
  readonly config?: FactoryConfig;
  /** The ui.yml App loads and saves; defaults to <temp root>/xdg/fac/ui.yml. */
  readonly uiPreferencesFile?: string;
  /** The layout tree App draws first; defaults to DEFAULT_LAYOUT. */
  readonly layout?: UiLayout;
  /** The clock App reads; defaults to 2026-01-01T12:00:00Z. */
  readonly now?: Date;
  /** Props for <App> that replace the harness defaults; undefined keeps the default. The harness owns `app`. */
  readonly appProps?: Partial<Omit<TuiAppProps, 'app'>>;
  /** Renders around <App>, for a parent such as TuiTabs; defaults to App alone. */
  readonly wrap?: (app: ReactElement) => ReactElement;
}

type AppProps = NonNullable<TuiHarnessOptions['appProps']>;

const DEFAULT_NOW = new Date('2026-01-01T12:00:00.000Z');
/** Longer than any spec runs, so a spec sees only the reloads its keys cause. */
const NO_POLL_MS = 60_000;
/** Runs nothing and exits 0. */
const IDLE_HANDOFF: TerminalHandoff = { run: () => Promise.resolve(0) };

function withoutUndefined(props: AppProps): AppProps {
  return Object.fromEntries(Object.entries<unknown>(props).filter(([, value]) => value !== undefined));
}

/** Renders <App> over a FakeFactoryApp in a temp repo root, or over a given app; owns its temp dir. */
export class TuiHarness {
  readonly copied: string[] = [];
  /** What App's dashboardUrl returns; undefined means no live fac web server. */
  dashboardUrl: string | undefined;
  /** Sequences App wrote through its MouseModeControl. */
  readonly mouseWrites: string[] = [];
  readonly opened: string[] = [];
  /** The fake App runs over; throws when `over` was given another app. */
  get app(): FakeFactoryApp {
    if (!(this.client instanceof FakeFactoryApp)) {
      throw new Error('This harness runs over an app that is not a FakeFactoryApp.');
    }

    return this.client;
  }

  get uiPreferencesFile(): string {
    return this.options.uiPreferencesFile;
  }

  private appProps: TuiAppProps | undefined;
  private instance: ReturnType<typeof render> | undefined;

  /** Background of the selected task row and the filled tab under the app's palette. */
  private get selectionFill(): string | undefined {
    return themeFor(this.client.config.workflow.tui.palette).text('ink', 'cyan').backgroundColor;
  }

  private constructor(
    private readonly root: string,
    private readonly client: FactoryAppApi,
    private size: TerminalSize,
    private readonly options: Required<Pick<TuiHarnessOptions, 'appProps' | 'layout' | 'uiPreferencesFile' | 'wrap'>>,
    private readonly env: RuntimeEnv
  ) {}

  static create(views: TaskView[], options: TuiHarnessOptions = {}): TuiHarness {
    return TuiHarness.build(
      root => new FakeFactoryApp(new FactoryPaths(root), views, options.config ?? tuiTestConfig()),
      options
    );
  }

  /** App over `app`, whose repo the caller owns; `options.config` does not apply. */
  static over(app: FactoryAppApi, options: Omit<TuiHarnessOptions, 'config'> = {}): TuiHarness {
    return TuiHarness.build(() => app, options);
  }

  private static build(appIn: (root: string) => FactoryAppApi, options: TuiHarnessOptions): TuiHarness {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-tui-'));

    return new TuiHarness(
      root,
      appIn(root),
      { ...DEFAULT_SIZE, ...options.size },
      {
        uiPreferencesFile: options.uiPreferencesFile ?? path.join(root, 'xdg', 'fac', 'ui.yml'),
        appProps: withoutUndefined(options.appProps ?? {}),
        layout: options.layout ?? DEFAULT_LAYOUT,
        wrap: options.wrap ?? (app => app),
      },
      new SettableClockEnv(options.now ?? DEFAULT_NOW)
    );
  }

  /** Label of the selected tab: the tab-strip label filled cyan or underlined; undefined outside the task view. */
  activeTab(): string | undefined {
    return this.selectedTabCell()?.label.trim();
  }

  /** The cell of the heading of the bordered card titled `title`. */
  cardHeading(title: string): { x: number; y: number } {
    const heading = `│ ${title}`;
    const rows = this.frame().split('\n');
    const y = rows.findIndex((row, index) => rows[index - 1]?.includes('╭') === true && row.includes(heading));
    if (y < 0) {
      throw new Error(`No card is titled "${title}":\n${this.frame()}`);
    }

    return { x: (rows[y]?.indexOf(heading) ?? 0) + 2, y };
  }

  /** The first cell of `text` in the plain frame, 0-based; throws when the frame does not show it. */
  cellOf(text: string): { x: number; y: number } {
    const rows = this.frame().split('\n');
    const y = rows.findIndex(row => row.includes(text));
    if (y < 0) {
      throw new Error(`"${text}" is not in the frame:\n${this.frame()}`);
    }

    return { x: rows[y]?.indexOf(text) ?? 0, y };
  }

  /** Writes an SGR left press at 0-based (x, y), then the release. */
  async click(point: { x: number; y: number }): Promise<void> {
    await this.press(sgrReport(0, point, 'M'), sgrReport(0, point, 'm'));
  }

  dispose(): void {
    this.instance?.unmount();
    fs.rmSync(this.root, { recursive: true, force: true });
  }

  /** Writes an SGR motion report with the left button held at 0-based (x, y). */
  async drag(point: { x: number; y: number }): Promise<void> {
    await this.press(sgrReport(32, point, 'M'));
  }

  /** The top left corners of the boxes with the cyan focus border, from the top down. */
  focusedCorners(): { x: number; y: number }[] {
    const frame = this.styledFrame();
    const { color } = themeFor(this.client.config.workflow.tui.palette).focusBorder;

    return frame.rows.flatMap((row, y) =>
      Array.from(row).flatMap((cell, x) => (cell === '╭' && frame.styleAt(y, x).fg === color ? [{ x, y }] : []))
    );
  }

  footerRow(): string {
    return this.frame().split('\n').at(-1) ?? '';
  }

  /** Plain frame: every SGR and OSC 8 sequence removed. */
  frame(): string {
    return this.styledFrame().rows.join('\n');
  }

  frameCount(): number {
    return this.rendered().frames.length;
  }

  /** Whether the card titled `title` has the cyan focus border. */
  isCardFocused(title: string): boolean {
    const { x, y } = this.cardHeading(title);

    return (
      this.styledFrame().styleAt(y, x - 2).fg === themeFor(this.client.config.workflow.tui.palette).focusBorder.color
    );
  }

  /** Writes an SGR left press at 0-based (x, y) with no release. */
  async mouseDown(point: { x: number; y: number }): Promise<void> {
    await this.press(sgrReport(0, point, 'M'));
  }

  /** Writes each key to stdin and waits after each (Ink flushes a lone ESC after 20 ms). */
  async press(...keys: string[]): Promise<void> {
    for (const key of keys) {
      this.rendered().stdin.write(key);
      await settle();
    }
  }

  /**
   * Writes each key in its own stdin read, one microtask turn apart: later than a commit React queues as a
   * microtask, earlier than one it queues on a Scheduler task. Then waits as press() does.
   */
  async pressRapidly(...keys: string[]): Promise<void> {
    for (const key of keys) {
      this.rendered().stdin.write(key);

      await new Promise<void>(resolve => {
        queueMicrotask(resolve);
      });
    }
    await settle();
  }

  /** The last frame as written, escape sequences included. */
  rawFrame(): string {
    return this.rendered().lastFrame() ?? '';
  }

  /** Writes an SGR left release at 0-based (x, y). */
  async release(point: { x: number; y: number }): Promise<void> {
    await this.press(sgrReport(0, point, 'm'));
  }

  /**
   * ink-testing-library's Stdout has a getter-only `columns` and no `rows`, so the size is defined on the
   * instance and announced with 'resize', which Ink's useWindowSize listens to.
   */
  async resize(size: TerminalSize): Promise<void> {
    this.size = size;
    this.applySize();
    await settle();
  }

  /** Id of the task-list row filled cyan; undefined when no row is selected or outside the list. */
  selectedTaskId(): string | undefined {
    const frame = this.styledFrame();

    for (const [index, text] of frame.rows.entries()) {
      for (const match of text.matchAll(TASK_ROW)) {
        const [, beforeId = '', taskId] = match;
        if (frame.styleAt(index, match.index + beforeId.length).bg === this.selectionFill) {
          return taskId;
        }
      }
    }

    return undefined;
  }

  /** Gives the running App another layout tree. */
  async setLayout(layout: UiLayout): Promise<void> {
    if (this.appProps === undefined) {
      throw new Error('Call start() first.');
    }
    this.appProps = { ...this.appProps, layouts: fixedLayoutSource(layout) };
    this.rendered().rerender(this.options.wrap(<App {...this.appProps} />));
    await settle();
  }

  /** Renders App at the harness size; call after writing files so the first frame sees them. */
  async start(): Promise<void> {
    const mouse = new TerminalMouseMode(sequence => void this.mouseWrites.push(sequence));

    const userConfig = new UserConfigPaths(path.join(this.root, 'xdg', 'fac'));

    this.appProps = {
      editor: 'true',
      keyBindings: DEFAULT_KEY_BINDINGS,
      editMode: 'emacs',
      pollMs: NO_POLL_MS,
      clipboard: { copy: text => void this.copied.push(text) },
      linkOpener: { open: url => void this.opened.push(url) },
      mouse,
      startedFromQueue: [],
      dashboardUrl: () => this.dashboardUrl,
      preferences: new FileUiPreferences(this.options.uiPreferencesFile),
      env: this.env,
      handoff: IDLE_HANDOFF,
      layouts: fixedLayoutSource(this.options.layout),
      layoutChanges: new LayoutStore(openLayoutFiles(userConfig)),
      layoutAgent: new LayoutAgent({ app: this.client, userConfig }),
      ...this.options.appProps,
      app: this.client,
    };

    this.instance = render(this.options.wrap(<App {...this.appProps} />));

    this.applySize();
    await settle();
  }

  /** The status line: the row above the footer. */
  statusRow(): string {
    return this.frame().split('\n').at(-2) ?? '';
  }

  styledFrame(): AnsiFrame {
    return AnsiFrame.parse(this.rendered().lastFrame() ?? '');
  }

  /** The first cell of the label of the tab with `view`, in the tab strip of a task with `fileCount` files. */
  tabCell(view: SingleView, fileCount: number): { x: number; y: number } {
    const tabs = this.tabs();
    const index = tabs.findIndex(tab => tabHoldsView(tab, view));
    const cell = tabStripCells(tabs, fileCount)[index];
    if (cell === undefined) {
      throw new Error(`The tab strip has no ${view} tab.`);
    }

    return { x: cell.start + 1, y: this.tabStripRow() };
  }

  /** 'tabs' when the selected tab is filled, 'panel' when it is underlined. */
  tabCue(): 'panel' | 'tabs' | undefined {
    const cell = this.selectedTabCell();
    if (cell === undefined) {
      return undefined;
    }

    return cell.filled ? 'tabs' : 'panel';
  }

  /** The box under the tab strip; undefined outside the task view. */
  taskPanel(): Box | undefined {
    const stripRow = this.tabStripRow();
    if (stripRow < 0) {
      return undefined;
    }
    const y = stripRow + 2;

    return { x: 0, y, width: this.size.columns, height: this.size.rows - y - STATUS_ROWS };
  }

  /**
   * Types into an open LineInput, the focused Chat input or the prompt of the detail pane or the gate tab: waits until the input is on screen,
   * writes the text and waits until it echoes back, so a slow render cannot drop keys.
   */
  async type(text: string): Promise<void> {
    await this.waitFor(frame => TEXT_ENTRY_MARKERS.some(marker => frame.includes(marker)));
    await settle();
    this.rendered().stdin.write(text);
    await this.waitFor(frame => frame.includes(text.slice(-20)));
  }

  /** Polls the frame until `predicate` holds; throws after WAIT_TIMEOUT_MS. */
  async waitFor(predicate: (frame: string) => boolean): Promise<void> {
    for (let waited = 0; waited < WAIT_TIMEOUT_MS; waited += POLL_MS) {
      if (predicate(this.frame())) {
        return;
      }
      await new Promise(resolve => setTimeout(resolve, POLL_MS));
    }
    throw new Error(`Timed out waiting for the frame:\n${this.frame()}`);
  }

  /** Waits until a poll lists the tasks again and App shows the result; needs a short `pollMs`. */
  async waitForReload(): Promise<void> {
    const before = this.app.listTasks.mock.calls.length;
    await this.waitFor(() => this.app.listTasks.mock.calls.length > before);
    await settle();
  }

  /** Writes one SGR wheel report at 0-based (x, y). */
  async wheel(direction: 'down' | 'up', point: { x: number; y: number }): Promise<void> {
    await this.press(sgrReport(direction === 'up' ? 64 : 65, point, 'M'));
  }

  /** Appends raw JSONL lines to a run's log (command runs). */
  writeRawRunLog(taskId: string, run: LoggedRunRecord, lines: readonly string[]): void {
    const file = path.join(this.client.paths.taskDir(taskId), run.logPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, lines.map(line => `${line}\n`).join(''));
  }

  /** Appends turns to a fake-runner run log: {"text": ...} per text turn, {"tool": ...} per tool turn. */
  writeRunLog(taskId: string, run: LoggedRunRecord, turns: readonly RunTurn[]): void {
    this.writeRawRunLog(
      taskId,
      run,
      turns.map(turn => JSON.stringify(typeof turn === 'string' ? { text: turn } : turn))
    );
  }

  writeTaskFile(taskId: string, name: string, content: string): void {
    const file = path.join(this.client.paths.taskDir(taskId), name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  private applySize(): void {
    const { stdout } = this.rendered();
    Object.defineProperty(stdout, 'columns', { value: this.size.columns, configurable: true });
    Object.defineProperty(stdout, 'rows', { value: this.size.rows, configurable: true });
    stdout.emit('resize');
  }

  private layoutTabs(): TaskViewTabs {
    return taskViewTabs(this.appProps?.layouts?.current().layout ?? DEFAULT_LAYOUT);
  }

  private rendered(): ReturnType<typeof render> {
    if (this.instance === undefined) {
      throw new Error('Call start() first.');
    }

    return this.instance;
  }

  private selectedTabCell(): { label: string; filled: boolean } | undefined {
    const frame = this.styledFrame();
    const stripRow = this.tabStripRow();
    const row = frame.rows[stripRow] ?? '';
    const styles = Array.from(row, (_, x) => frame.styleAt(stripRow, x));
    const filled = styles.some(style => style.bg === this.selectionFill);
    const isSelected = (style: CellStyle) => (filled ? style.bg === this.selectionFill : style.underline);
    const start = styles.findIndex(isSelected);

    return start < 0 ? undefined : { label: row.slice(start, styles.findLastIndex(isSelected) + 1), filled };
  }

  private stripRowOf(firstLabel: string): number {
    const { rows } = this.styledFrame();

    return rows.findIndex(
      (row, index) => row.startsWith(` ${firstLabel} `) && TAB_STRIP_RULE.test(rows[index + 1] ?? '')
    );
  }

  /** The tabs on screen: the layout's, after the gate's tab while the strip shows one. */
  private tabs(): TaskViewTabs {
    const tabs = this.layoutTabs();

    return this.stripRowOf(GATE_TAB_LABEL) < 0 ? tabs : withGateTab(tabs);
  }

  /** The row that starts with the first tab's label and has the rule under it; -1 outside the task view. */
  private tabStripRow(): number {
    return this.stripRowOf(this.tabs()[0].label);
  }
}

/**
 * Waits SETTLE_MS, then one setImmediate turn: under CPU load the timer can fire before React's Scheduler
 * task (a setImmediate queued earlier) has committed a mouse event's update.
 */
async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, SETTLE_MS));
  await new Promise(resolve => setImmediate(resolve));
}
