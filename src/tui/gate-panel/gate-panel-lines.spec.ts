import { describe, expect, it } from 'vitest';

import type { GateQuestions } from '../../tasks/gate-questions.js';
import type { Span } from '../text/styled-text.js';
import type { HighlightedOption } from './gate-panel-state.js';

import { FORMATS_QUESTION, GateFixture, STORE_QUESTION } from '../../testing/gate-fixture.js';
import { lineText } from '../text/styled-text.js';
import { type GatePanelLines, gatePanelLines } from './gate-panel-lines.js';

interface PanelOptions {
  readonly highlight?: HighlightedOption;
  readonly focusKey?: string;
  readonly width?: number;
}

function panelOf(gate: GateQuestions, options: PanelOptions = {}): GatePanelLines {
  return gatePanelLines({
    gate,
    highlight: options.highlight,
    focusKey: options.focusKey,
    width: options.width ?? 80,
  });
}

function textsOf(gate: GateQuestions, options: PanelOptions = {}): string[] {
  return panelOf(gate, options).lines.map(lineText);
}

/** validGate with its first option's preview set. */
function previewed(preview: string): GateQuestions {
  const gate = GateFixture.validGate();

  return {
    ...gate,
    questions: gate.questions.map((question, index) => ({
      ...question,
      options: question.options.map((option, at) => (index === 0 && at === 0 ? { ...option, preview } : option)),
    })),
  };
}

/** The rows under the first option's description, up to the second option. */
function previewRows(preview: string, width = 80): string[] {
  const texts = textsOf(previewed(preview), { width });

  return texts.slice(texts.findIndex(text => text.includes('staging.')) + 1, texts.indexOf('   Postgres'));
}

function spanOf(panel: GatePanelLines, text: string): Span | undefined {
  return panel.lines.flatMap(line => line.spans).find(piece => piece.text.includes(text));
}

describe('gatePanelLines', () => {
  it('lists the summary and every question with its options and Other', () => {
    expect(textsOf(GateFixture.validGate('weigh-options'))).toEqual([
      'Waiting at the weigh-options gate',
      'Pick the session store and the export formats.',
      '',
      `1. ${STORE_QUESTION}`,
      '   pick one',
      '   Redis (Recommended)',
      '     Already runs in staging.',
      '   Postgres',
      '     One store for everything.',
      '   Other: your own answer',
      '',
      `2. ${FORMATS_QUESTION}`,
      '   pick any',
      '   CSV (Recommended)',
      '     Opens in spreadsheets.',
      '   JSON',
      '     Keeps nested fields.',
      '   Other: your own answer',
    ]);
  });

  it('shows a gate with no questions as its heading and summary', () => {
    const panel = panelOf({ ...GateFixture.validGate('plan'), questions: [] });

    expect(panel.lines.map(lineText)).toEqual([
      'Waiting at the plan gate',
      'Pick the session store and the export formats.',
    ]);

    expect(panel.blocks).toEqual([]);
  });

  it('keeps each line of a summary on its own row', () => {
    const gate = { ...GateFixture.validGate(), summary: 'First.\nSecond.', questions: [] };

    expect(textsOf(gate).slice(1)).toEqual(['First.', 'Second.']);
  });

  it('colours the recommended suffix green apart from its label', () => {
    const panel = panelOf(GateFixture.validGate());

    expect(spanOf(panel, 'Redis')).toMatchObject({ text: 'Redis', tone: 'bright' });
    expect(spanOf(panel, '(Recommended)')).toMatchObject({ text: ' (Recommended)', tone: 'green' });
  });

  it('marks the highlighted option with > and fills its whole label', () => {
    const panel = panelOf(GateFixture.validGate(), { highlight: { question: 1, option: 0 } });
    const marked = panel.lines.filter(line => lineText(line).startsWith(' > '));

    expect(marked.map(lineText)).toEqual([' > CSV (Recommended)']);
    expect(marked[0]?.spans.slice(1).every(piece => piece.tone === 'ink' && piece.background === 'cyan')).toBe(true);
  });

  it('marks a highlighted Other', () => {
    expect(textsOf(GateFixture.validGate(), { highlight: { question: 0, option: 2 } })).toContain(
      ' > Other: your own answer'
    );
  });
});

describe('the focus hint', () => {
  it('names the key after the heading without adding a line', () => {
    const gate = GateFixture.validGate('plan');
    const hinted = textsOf(gate, { focusKey: 'right' });

    expect(hinted[0]).toBe('Waiting at the plan gate  right: focus the gate');
    expect(hinted.slice(1)).toEqual(textsOf(gate).slice(1));
  });

  it('stays away when the heading leaves it no room', () => {
    const gate = GateFixture.validGate('plan');

    expect(textsOf(gate, { focusKey: 'right', width: 46 })[0]).toBe('Waiting at the plan gate');
    expect(textsOf(gate, { focusKey: 'right', width: 47 })[0]).toBe('Waiting at the plan gate  right: focus the gate');
  });
});

describe('previews', () => {
  it("keeps a text preview's indentation", () => {
    expect(previewRows('a\n    b')).toEqual(['     a', '         b']);
  });

  it.each([
    { name: 'words', line: `    ${'word '.repeat(12).trim()}` },
    { name: 'one long token', line: `    ${'x'.repeat(70)}` },
  ])('keeps the indentation of a wrapped preview line of $name', ({ line }) => {
    const rows = previewRows(line, 40);

    expect(rows.length).toBeGreaterThan(1);
    expect(rows.map(row => row.search(/\S/))).toEqual(rows.map(() => 9));
    expect(rows.every(row => row.length <= 40)).toBe(true);
  });

  it('keeps a blank line inside a text preview', () => {
    expect(previewRows('a\n\nb').map(row => row.trim())).toEqual(['a', '', 'b']);
  });

  it('links an https preview', () => {
    const panel = panelOf(previewed('https://example.com/board'));

    expect(spanOf(panel, 'https://example.com/board')).toMatchObject({
      tone: 'code',
      underline: true,
      url: 'https://example.com/board',
    });
  });

  it('shows a URL that is not printable ASCII as plain text', () => {
    const link = spanOf(panelOf(previewed('https://example.com/café')), 'https://example.com/');

    expect(link?.text).toBe('https://example.com/café');
    expect(link?.url).toBeUndefined();
  });

  it('removes escape sequences', () => {
    const gate = { ...previewed('\u001B[31mred\u001B[0m'), summary: 'Pick\u001B]8;;https://evil.example\u0007 one.' };
    const text = textsOf(gate).join('\n');

    expect(text).toContain('     red');
    expect(text).toContain('Pick one.');
    expect(text).not.toContain('\u001B');
  });
});

describe('option blocks', () => {
  it('cover every line of the panel once, in file order', () => {
    const { lines, blocks } = panelOf(GateFixture.fourByFour(), { width: 40 });

    expect(blocks).toHaveLength(20);
    expect(blocks.map(block => block.start)).toEqual([0, ...blocks.slice(0, -1).map(block => block.end)]);
    expect(blocks.at(-1)?.end).toBe(lines.length);
  });

  it("point at each option's label, and the first of a question owns its text", () => {
    const { lines, blocks } = panelOf(GateFixture.validGate());
    const texts = lines.map(lineText);

    expect(blocks.map(block => texts[block.labelLine]?.trim())).toEqual([
      'Redis (Recommended)',
      'Postgres',
      'Other: your own answer',
      'CSV (Recommended)',
      'JSON',
      'Other: your own answer',
    ]);

    expect(texts.slice(blocks[3]?.start, blocks[3]?.labelLine)).toEqual(['', `2. ${FORMATS_QUESTION}`, '   pick any']);
  });

  it.each([24, 40, 80])('keep every line inside %i columns', width => {
    const texts = textsOf(GateFixture.fourByFour(), { width, highlight: { question: 0, option: 0 } });

    expect(texts.filter(text => text.length > width)).toEqual([]);
  });
});
