import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { render } from 'ink-testing-library';

import type { TaskView } from '../engine/engine-contracts.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { App } from '../tui/app.js';
import { FakeFactoryApp, type LoggedRunRecord } from './fake-factory-app.js';

export const KEYS = {
  up: '\u001B[A',
  down: '\u001B[B',
  right: '\u001B[C',
  left: '\u001B[D',
  enter: '\r',
  tab: '\t',
  esc: '\u001B',
} as const;

const SETTLE_MS = 50;
const POLL_MS = 10;
const WAIT_TIMEOUT_MS = 2000;
const LINE_INPUT_HINT = '(enter to send, esc to cancel)';
const TAB_LABEL = /^(Overview|Chat|Brief|Log|[\w.-]+\.md)$/;

export interface TuiHarnessOptions {
  /** Ids the queue started just before launch. */
  readonly startedFromQueue?: readonly string[];
}

/** Renders <App> over a temp repo root with a FakeFactoryApp; owns the temp dir. */
export class TuiHarness {
  readonly copied: string[] = [];
  readonly opened: string[] = [];
  private instance: ReturnType<typeof render> | undefined;

  private constructor(
    private readonly root: string,
    readonly app: FakeFactoryApp,
    private readonly options: TuiHarnessOptions,
  ) {}

  static create(views: TaskView[], options: TuiHarnessOptions = {}): TuiHarness {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-tui-'));
    return new TuiHarness(root, new FakeFactoryApp(new FactoryPaths(root), views), options);
  }

  writeTaskFile(taskId: string, name: string, content: string): void {
    const file = path.join(this.app.paths.taskDir(taskId), name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  /** Appends turns to a fake-runner run log, one {"text": ...} line each. */
  writeRunLog(taskId: string, run: LoggedRunRecord, turns: readonly string[]): void {
    const lines = turns.map((text) => `${JSON.stringify({ text })}\n`).join('');
    const file = path.join(this.app.paths.taskDir(taskId), run.logPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, lines);
  }

  /** Renders App; call after writing files so the first frame sees them. */
  async start(): Promise<void> {
    this.instance = render(
      <App
        app={this.app}
        editor="true"
        pollMs={60_000}
        clipboard={{ copy: (text) => void this.copied.push(text) }}
        linkOpener={{ open: (url) => void this.opened.push(url) }}
        startedFromQueue={this.options.startedFromQueue}
      />,
    );
    await settle();
  }

  /** Writes each key to stdin and waits after each (Ink flushes a lone ESC after 20 ms). */
  async press(...keys: string[]): Promise<void> {
    for (const key of keys) {
      this.rendered().stdin.write(key);
      await settle();
    }
  }

  /**
   * Types into the open r/t line input: waits until the input is on screen, writes the text and waits until
   * it echoes back, so a slow render under parallel test load cannot drop keys.
   */
  async type(text: string): Promise<void> {
    await this.waitFor((frame) => frame.includes(LINE_INPUT_HINT));
    await settle();
    this.rendered().stdin.write(text);
    await this.waitFor((frame) => frame.includes(text));
  }

  /** Polls the frame until `predicate` holds; throws after WAIT_TIMEOUT_MS. */
  async waitFor(predicate: (frame: string) => boolean): Promise<void> {
    for (let waited = 0; waited < WAIT_TIMEOUT_MS; waited += POLL_MS) {
      if (predicate(this.frame())) return;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new Error(`Timed out waiting for the frame:\n${this.frame()}`);
  }

  frame(): string {
    return this.rendered().lastFrame() ?? '';
  }

  frameCount(): number {
    return this.rendered().frames.length;
  }

  /** The single bracketed tab label in the frame, or undefined. Test file contents must not contain such labels. */
  activeTab(): string | undefined {
    const matches = [...this.frame().matchAll(/\[([^\]\s]+)\]/g)]
      .map((match) => match[1] ?? '')
      .filter((label) => TAB_LABEL.test(label));
    if (matches.length > 1) {
      throw new Error(`More than one active tab: ${matches.join(', ')}`);
    }
    return matches[0];
  }

  dispose(): void {
    this.instance?.unmount();
    fs.rmSync(this.root, { recursive: true, force: true });
  }

  private rendered(): ReturnType<typeof render> {
    if (this.instance === undefined) {
      throw new Error('Call start() first.');
    }
    return this.instance;
  }
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}
