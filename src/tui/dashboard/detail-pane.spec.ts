import { describe, expect, it } from 'vitest';

import type { GateQuestions } from '../../tasks/gate-questions.js';

import { taskView } from '../../testing/fake-factory-app.js';
import { GateFixture } from '../../testing/gate-fixture.js';
import { gatePaneBuild } from '../../testing/gate-pane-fixture.js';
import { gateKey, initialGatePanel } from '../gate-panel/gate-panel-state.js';
import { EMPTY_EDITOR } from '../line-editor.js';
import { lineText } from '../text/styled-text.js';
import { buildDetailPane, buildGatePane, type DetailPaneBuild } from './detail-pane.js';

const LAYOUT = { detailWidth: 80, detailRows: 10 };
const GATE = GateFixture.fourByFour('plan');
const NOTE = 'The planned size is 850 production lines; the cap is 600 production lines. Approving continues.';

function buildOf(gate: GateQuestions | undefined, overrides: Partial<DetailPaneBuild> = {}): DetailPaneBuild {
  return {
    view: taskView('T-001', { status: gate === undefined ? 'running' : 'awaiting_gate', stage: 'plan' }),
    attention: gate === undefined ? { kind: 'none' } : { kind: 'gate', stage: gate.stage, gate },
    gateState: target => initialGatePanel(target.gate),
    gateFocus: 'none',
    boardLinks: () => [],
    prompt: { draft: EMPTY_EDITOR, focused: false, focusKey: 'm' },
    changeSize: undefined,
    decisions: [],
    artifacts: { pullRequest: undefined, links: [] },
    now: new Date('2026-01-01T10:00:00.000Z'),
    internals: undefined,
    queue: {},
    openKey: 'enter',
    briefLead: '',
    briefReply: undefined,
    layout: LAYOUT,
    stored: undefined,
    ...overrides,
  };
}

describe('buildDetailPane', () => {
  it('puts the gate panel first, so its block lines index the pane', () => {
    const { lines, blocks } = buildDetailPane(buildOf(GATE));
    const last = blocks.at(-1);

    expect(lines.slice(0, 1).map(lineText)).toEqual(['Waiting at the plan gate  0 of 4 answered']);
    expect(blocks).toHaveLength(20);
    expect(lines.slice(last?.labelLine, last?.end).map(lineText)).toEqual(['   [ ] Other: your own answer']);
  });

  it.each([80, 40])('shows the note under the heading and keeps the block lines right at %i columns', detailWidth => {
    const { lines, blocks } = buildDetailPane(
      buildOf(GATE, {
        attention: { kind: 'gate', stage: GATE.stage, gate: GATE, note: NOTE },
        layout: { ...LAYOUT, detailWidth },
      })
    );

    const texts = lines.map(line => lineText(line).trim());

    const noteRow = texts.findIndex(text => text.startsWith('The planned size'));
    const summaryRow = texts.findIndex(text => text.startsWith('Answer four'));

    const labels = GATE.questions.flatMap(({ options }) => [
      ...options.map(option => option.label),
      'Other: your own answer',
    ]);

    const labelTexts = blocks.map(block => texts[block.labelLine]?.replace(/^(\( \)|\[ \]) /, ''));

    expect(texts.slice(0, noteRow).join('  ')).toBe('Waiting at the plan gate  0 of 4 answered');
    expect(texts.slice(noteRow, summaryRow).join(' ')).toBe(NOTE);
    expect(blocks[0]?.start).toBe(0);
    expect(labelTexts).toEqual(labels);
  });

  it("draws the gate's highlight and picks while it has the keys", () => {
    const gateState: DetailPaneBuild['gateState'] = ({ gate }) => ({
      highlight: { question: 0, option: 1 },
      picks: gate.questions.map(() => ({ options: [1], other: EMPTY_EDITOR })),
    });

    const { lines, blocks } = buildDetailPane(buildOf(GATE, { gateState, gateFocus: 'options' }));

    expect(lines.slice(blocks[1]?.labelLine).map(lineText)[0]).toBe(' > (x) Choice 1.2');
  });

  it('measures the pane its scroll is kept within', () => {
    const { lines, extent } = buildDetailPane(buildOf(GATE));

    expect(extent).toMatchObject({ taskId: 'T-001', gateKey: gateKey(GATE), lineCount: lines.length, rows: 10 });
    expect(lines.slice(extent.promptIndex).map(lineText)[0]).toContain('reply to the gate and move the task on');
  });

  it('opens at the stored scroll of the same task and gate', () => {
    const stored = { taskId: 'T-001', gateKey: gateKey(GATE), position: 5 };

    expect(buildDetailPane(buildOf(GATE, { stored })).window.scroll).toBe(5);
    expect(buildDetailPane(buildOf(GateFixture.validGate('plan'), { stored })).window.scroll).toBe(0);
  });

  it('scrolls just far enough to show every row of a tall prompt', () => {
    const { lines, window } = buildDetailPane(
      buildOf(GATE, {
        prompt: { draft: { text: 'a\nb\nc' }, focused: true, focusKey: undefined },
        stored: { taskId: 'T-001', gateKey: gateKey(GATE), position: 'prompt' },
      })
    );

    const shown = lines.slice(window.scroll, window.scroll + window.viewport).map(lineText);

    expect(window.viewport).toBe(LAYOUT.detailRows - 1);
    expect(shown.slice(-3)).toEqual(['> a', '  b', '  c ']);
  });

  it('gives the gate questions the rows of questionRows', () => {
    expect(buildDetailPane(buildOf(GATE, { questionRows: 4 })).extent.rows).toBe(4);
  });

  it('has no options without a gate', () => {
    const { blocks, extent } = buildDetailPane(buildOf(undefined));

    expect(blocks).toEqual([]);
    expect(extent.gateKey).toBeUndefined();
  });
});

describe('buildGatePane', () => {
  it('draws the gate panel and the prompt, and none of the other sections', () => {
    const { lines, blocks, extent } = buildGatePane(gatePaneBuild(GATE));
    const texts = lines.map(lineText);

    expect(texts[0]).toBe('Waiting at the plan gate  0 of 4 answered');
    expect(blocks).toHaveLength(20);
    expect(texts.at(-1)).toContain('reply to the gate and move the task on');
    expect(extent.promptIndex).toBe(lines.length - 1);
    expect(texts.some(text => text.startsWith('changes'))).toBe(false);
  });

  it('gives the gate questions the rows of the layout without questionRows', () => {
    expect(buildGatePane(gatePaneBuild(GATE)).extent.rows).toBe(gatePaneBuild(GATE).layout.detailRows);
  });

  it('keeps the scroll of the same gate on the dashboard', () => {
    const { extent } = buildDetailPane(buildOf(GATE));
    const stored = { taskId: extent.taskId, gateKey: extent.gateKey, position: 5 };

    expect(buildGatePane(gatePaneBuild(GATE, { stored })).window.scroll).toBe(5);
  });
});
