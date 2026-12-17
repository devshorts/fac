import { onTestFinished } from 'vitest';

import type { FactoryConfig } from '../config/schema.js';
import type { TaskView } from '../engine/engine-contracts.js';
import type { GateQuestions } from '../tasks/gate-questions.js';
import type { Box, TerminalSize } from '../tui/screen-layout.js';

import { PersonaSchema, WorkflowSchema } from '../config/schema.js';
import { dashboardLayout } from '../tui/dashboard/dashboard-layout.js';
import { gatePanelLines } from '../tui/gate-panel/gate-panel-lines.js';
import { initialGatePanel } from '../tui/gate-panel/gate-panel-state.js';
import { innerWidth, PANEL_BODY_TOP } from '../tui/screen-layout.js';
import { lineText } from '../tui/text/styled-text.js';
import { PALETTE } from '../views/palette.js';
import { taskView, type TaskViewOptions, tuiTestConfig } from './fake-factory-app.js';
import { TuiHarness, type TuiHarnessOptions } from './tui-harness.js';

export const SHORT: TerminalSize = { columns: 80, rows: 24 };
export const WIDE: TerminalSize = { columns: 120, rows: 60 };
export const BELOW = /v \d+ more below/;
/** The highlight and the mark before an option's label. */
const HIGHLIGHT = /^ > [([][ x][)\]] /;
/** How the first row under the gate questions starts in a pane with a message input. */
const TALK_TEXT_START = 'Talking keeps the gate open';
const OPTION = /^(?: {3}| > )([([][ x][)\]]) (.*)$/;

/** The test config with one stage, which `persona` runs and which waits for a person. */
export function configWithStage(name: string, persona = 'planner'): FactoryConfig {
  const config = tuiTestConfig();
  const stage = { name, description: 'Weigh them', persona, gate: 'human' };
  const added = PersonaSchema.parse({ name: persona, description: 'Weighs', prompt: 'Weigh.' });

  return {
    ...config,
    workflow: WorkflowSchema.parse({ stages: [stage] }),
    personas: new Map([[persona, added], ...config.personas]),
  };
}

/** A task that waits at `gate`. */
export function atGate(id: string, gate: GateQuestions, task: Partial<TaskViewOptions> = {}): TaskView {
  return taskView(id, {
    status: 'awaiting_gate',
    stage: gate.stage,
    gateQuestionCount: gate.questions.length,
    ...task,
  });
}

/** The dashboard with T-001 at a gate and selected; closed when the test ends. Pane methods read the task view's panel while it is open. */
export class GateScreen {
  private constructor(
    readonly h: TuiHarness,
    private readonly size: TerminalSize
  ) {}

  static async open(
    gate: GateQuestions,
    options: TuiHarnessOptions & {
      others?: readonly TaskView[];
      size?: TerminalSize;
      task?: Partial<TaskViewOptions>;
    } = {}
  ): Promise<GateScreen> {
    const { others = [], size = WIDE, task, ...harnessOptions } = options;
    const h = TuiHarness.create([atGate('T-001', gate, task), ...others], { ...harnessOptions, size });

    onTestFinished(() => {
      h.dispose();
    });

    h.writeTaskFile('T-001', 'gate.json', JSON.stringify(gate));
    await h.start();

    return new GateScreen(h, size);
  }

  /** Whether the detail pane's border is drawn in the colour of the pane with the keys. */
  detailFocused(): boolean {
    const { x, y } = this.pane();

    return this.h.styledFrame().styleAt(y, x).fg === PALETTE.cyan;
  }

  /** The text rows with the gate questions, without the pane's border and what `talkRows` returns. */
  detailRows(): string[] {
    return this.paneRows().slice(0, this.questionRowCount());
  }

  /** Calls `move` until the sign for lines below is gone; returns each frame's pane rows. */
  async framesToTheEnd(move: () => Promise<void>): Promise<string[][]> {
    const frames = [this.detailRows()];

    for (let moves = 0; moves < 120 && BELOW.test(this.detailRows().at(-1) ?? ''); moves += 1) {
      await move();
      frames.push(this.detailRows());
    }

    return frames;
  }

  /** The highlighted option's label; undefined when none is in view. */
  highlighted(): string | undefined {
    return this.detailRows()
      .find(row => HIGHLIGHT.test(row))
      ?.replace(HIGHLIGHT, '');
  }

  /** The labels of the marked options in view, in order. */
  marked(): string[] {
    return this.detailRows().flatMap(row => {
      const [, mark = '', label = ''] = OPTION.exec(row) ?? [];

      return mark.includes('x') ? [label] : [];
    });
  }

  /** The gate panel's lines at the pane's width with nothing picked, each once. */
  panelTexts(gate: GateQuestions): string[] {
    const width = innerWidth(this.pane().width);
    const { lines } = gatePanelLines({ gate, state: initialGatePanel(gate), focus: 'none', width });

    return [...new Set(lines.map(line => lineText(line).trimEnd()))];
  }

  /** The rows under the gate questions: what talking does, the conversation and the message input. */
  talkRows(): string[] {
    return this.paneRows().slice(this.questionRowCount());
  }

  async wheelOverDetail(direction: 'down' | 'up'): Promise<void> {
    const { x, y } = this.pane();
    await this.h.wheel(direction, { x: x + 3, y: y + 2 });
  }

  /** Turns the wheel over the first row under the gate questions. */
  async wheelOverTalk(direction: 'down' | 'up'): Promise<void> {
    const { x, y } = this.pane();
    await this.h.wheel(direction, { x: x + 3, y: y + PANEL_BODY_TOP + this.questionRowCount() });
  }

  private pane(): Box {
    return this.h.taskPanel() ?? dashboardLayout(this.size).detail;
  }

  private paneRows(): string[] {
    const { x, y, height } = this.pane();

    return this.h
      .frame()
      .split('\n')
      .slice(y + 1, y + height - 1)
      .map(row => row.slice(x + 2, -2).trimEnd());
  }

  private questionRowCount(): number {
    const rows = this.paneRows();
    const talkStart = rows.findIndex(row => row.startsWith(TALK_TEXT_START));

    return talkStart < 0 ? rows.length : talkStart;
  }
}
