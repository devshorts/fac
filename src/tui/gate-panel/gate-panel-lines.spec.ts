import { describe, expect, it } from 'vitest';

import type { GateQuestions } from '../../tasks/gate-questions.js';
import type { Span } from '../text/styled-text.js';
import type { GatePanelFocus, GatePanelState, HighlightedOption, QuestionPicks } from './gate-panel-state.js';

import { FORMATS_QUESTION, GateFixture, STORE_QUESTION } from '../../testing/gate-fixture.js';
import { lineText } from '../text/styled-text.js';
import { gateHeadingLines, type GatePanelLines, gatePanelLines } from './gate-panel-lines.js';
import { initialGatePanel } from './gate-panel-state.js';

interface PanelOptions {
  /** Gives the panel the keys, with this option highlighted. */
  readonly highlight?: HighlightedOption;
  readonly focus?: GatePanelFocus;
  readonly picks?: readonly QuestionPicks[];
  readonly width?: number;
}

function panelOf(gate: GateQuestions, options: PanelOptions = {}): GatePanelLines {
  const initial = initialGatePanel(gate);

  const state: GatePanelState = {
    highlight: options.highlight ?? initial.highlight,
    picks: options.picks ?? initial.picks,
  };

  const focus = options.focus ?? (options.highlight === undefined ? 'none' : 'options');

  return gatePanelLines({ gate, state, focus, width: options.width ?? 80 });
}

function picked(options: readonly number[], text = ''): QuestionPicks {
  return { options, other: { text } };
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

  return texts.slice(texts.findIndex(text => text.includes('staging.')) + 1, texts.indexOf('   ( ) Postgres'));
}

function spanOf(panel: GatePanelLines, text: string): Span | undefined {
  return panel.lines.flatMap(line => line.spans).find(piece => piece.text.includes(text));
}

describe('gatePanelLines', () => {
  it('lists the summary and every question with its options and Other', () => {
    expect(textsOf(GateFixture.validGate('weigh-options'))).toEqual([
      'Waiting at the weigh-options gate  0 of 2 answered',
      'Pick the session store and the export formats.',
      '',
      `1. ${STORE_QUESTION}`,
      '   pick one, not answered',
      '   ( ) Redis (Recommended)',
      '       Already runs in staging.',
      '   ( ) Postgres',
      '       One store for everything.',
      '   ( ) Other: your own answer',
      '',
      `2. ${FORMATS_QUESTION}`,
      '   pick any, not answered',
      '   [ ] CSV (Recommended)',
      '       Opens in spreadsheets.',
      '   [ ] JSON',
      '       Keeps nested fields.',
      '   [ ] Other: your own answer',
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

    expect(marked.map(lineText)).toEqual([' > [ ] CSV (Recommended)']);
    expect(marked[0]?.spans.slice(1).every(piece => piece.tone === 'ink' && piece.background === 'cyan')).toBe(true);
  });

  it('marks a highlighted Other', () => {
    expect(textsOf(GateFixture.validGate(), { highlight: { question: 0, option: 2 } })).toContain(
      ' > ( ) Other: your own answer'
    );
  });
});

describe('marks and counts', () => {
  const gate = GateFixture.validGate('weigh-options');

  it('marks picks and counts answers', () => {
    const texts = textsOf(gate, { picks: [picked([0]), picked([])] });

    expect(texts).toEqual(
      expect.arrayContaining([
        'Waiting at the weigh-options gate  1 of 2 answered',
        '   pick one, answered',
        '   (x) Redis (Recommended)',
        '   ( ) Postgres',
        '   pick any, not answered',
        '   [ ] CSV (Recommended)',
      ])
    );
  });

  it('marks every pick of a question that takes several, and own text beside them', () => {
    const texts = textsOf(gate, { picks: [picked([]), picked([0, 1], 'XML')] });

    expect(texts).toEqual(
      expect.arrayContaining(['   [x] CSV (Recommended)', '   [x] JSON', '   [x] Other: XML', '   pick any, answered'])
    );
  });

  it('leaves own text under a picked option unmarked', () => {
    expect(textsOf(gate, { picks: [picked([1], 'SQLite'), picked([])] })).toEqual(
      expect.arrayContaining(['   (x) Postgres', '   ( ) Other: SQLite'])
    );
  });

  it('colours marks and the answered state', () => {
    const panel = panelOf(gate, { picks: [picked([0]), picked([])], highlight: { question: 1, option: 0 } });

    expect(spanOf(panel, '(x)')?.tone).toBe('green');
    expect(spanOf(panel, '( )')?.tone).toBe('dim');
    expect(spanOf(panel, ' > [ ]')?.tone).toBe('cyan');
    expect(panel.lines.flatMap(line => line.spans).find(piece => piece.text === 'answered')?.tone).toBe('green');
    expect(spanOf(panel, 'not answered')?.tone).toBe('yellow');
    expect(spanOf(panel, '1 of 2 answered')).toMatchObject({ tone: 'text' });
  });

  it('moves the whole count to the next row when it does not fit beside the stage', () => {
    const picks = [picked([0]), picked([])];
    const fits = 'Waiting at the weigh-options gate  1 of 2 answered'.length;

    expect(textsOf(gate, { picks, width: fits })[0]).toBe('Waiting at the weigh-options gate  1 of 2 answered');

    expect(textsOf(gate, { picks, width: fits - 1 }).slice(0, 2)).toEqual([
      'Waiting at the weigh-options gate',
      '1 of 2 answered',
    ]);
  });

  it('gives a gate that cannot be read no count', () => {
    expect(gateHeadingLines({ stage: 'weigh-options', width: 80 }).map(lineText)).toEqual([
      'Waiting at the weigh-options gate',
    ]);
  });
});

describe('own text', () => {
  const gate = GateFixture.validGate('weigh-options');
  const other = { question: 0, option: 2 };

  it('wraps under its label', () => {
    const texts = textsOf(gate, { picks: [picked([], 'a store that the team already runs'), picked([])], width: 30 });
    const start = texts.findIndex(text => text.startsWith('   (x) Other: '));

    expect(texts.slice(start, start + 2)).toEqual(['   (x) Other: a store that the', '       team already runs']);
  });

  it('is one row of text input while it is typed', () => {
    const typing = { highlight: other, focus: 'typing' as const, width: 20 };

    expect(textsOf(gate, { ...typing, picks: [picked([], 'SQLite'), picked([])] })).toContain(' > (x) > SQLite ');

    expect(textsOf(gate, { ...typing, picks: [picked([], 'abcdefghijklmnop'), picked([])] })).toContain(
      ' > (x) ^ klmnop '
    );
  });

  it('names what to type while there is none', () => {
    expect(textsOf(gate, { highlight: other, focus: 'typing' })).toContain(' > ( ) >  your own answer');
  });

  it('removes escape sequences', () => {
    const picks = [picked([], '\u001B[31mred\u001B[0m'), picked([])];

    expect(textsOf(gate, { picks })).toContain('   (x) Other: red');
    expect(textsOf(gate, { picks, highlight: other, focus: 'typing' })).toContain(' > (x) > red ');
  });
});

describe('previews', () => {
  it("keeps a text preview's indentation", () => {
    expect(previewRows('a\n    b')).toEqual(['       a', '           b']);
  });

  it.each([
    { name: 'words', line: `    ${'word '.repeat(12).trim()}` },
    { name: 'one long token', line: `    ${'x'.repeat(70)}` },
  ])('keeps the indentation of a wrapped preview line of $name', ({ line }) => {
    const rows = previewRows(line, 40);

    expect(rows.length).toBeGreaterThan(1);
    expect(rows.map(row => row.search(/\S/))).toEqual(rows.map(() => 11));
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

    expect(text).toContain('       red');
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
      '( ) Redis (Recommended)',
      '( ) Postgres',
      '( ) Other: your own answer',
      '[ ] CSV (Recommended)',
      '[ ] JSON',
      '[ ] Other: your own answer',
    ]);

    expect(texts.slice(blocks[3]?.start, blocks[3]?.labelLine)).toEqual([
      '',
      `2. ${FORMATS_QUESTION}`,
      '   pick any, not answered',
    ]);
  });

  it.each([24, 40, 80])('keep every line inside %i columns', width => {
    const texts = textsOf(GateFixture.fourByFour(), { width, highlight: { question: 0, option: 0 } });

    expect(texts.filter(text => text.length > width)).toEqual([]);
  });
});
