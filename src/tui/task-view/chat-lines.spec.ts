import { describe, expect, it } from 'vitest';

import type { AgentChatItem } from '../../runners/runner.js';
import type { ChatBlock } from '../../views/chat-model.js';

import { lineText, type StyledLine } from '../text/styled-text.js';
import { CHAT_TEXT_COLUMN, chatLines, type ChatLinesOptions } from './chat-lines.js';

const AT = '2026-01-01T18:01:00.000Z';
const DAY_TWO = '2026-01-02T00:30:00.000Z';
const WIDE: ChatLinesOptions = { width: 80, expandTools: false };

function texts(lines: readonly StyledLine[]): string[] {
  return lines.map(lineText);
}

function message(speaker: 'agent' | 'you', name: string, text: string): ChatBlock {
  return { kind: 'message', speaker, name, at: AT, text };
}

function calls(...texts: string[]): AgentChatItem[] {
  return texts.map(text => ({ kind: 'tool', text }));
}

/** chatLines of blocks all dated AT, without the date line that starts them. */
function datedLines(blocks: readonly ChatBlock[], options: ChatLinesOptions): StyledLine[] {
  const [day, ...lines] = chatLines(blocks, options);

  expect(lineText(day ?? { spans: [] })).toBe('2026-01-01');

  return lines;
}

const TOOLS: ChatBlock = { kind: 'tools', at: AT, calls: calls('Bash ls', 'Edit a.ts') };

describe('chatLines', () => {
  it('draws a dim divider with dashes to the width', () => {
    const [line] = datedLines([{ kind: 'divider', stage: 'build', at: AT }], { ...WIDE, width: 40 });

    expect(lineText(line ?? { spans: [] })).toMatch(/^--- build 18:01 ---/);
    expect(lineText(line ?? { spans: [] })).toHaveLength(40);
    expect(line?.spans.every(piece => piece.tone === 'dim')).toBe(true);
  });

  it.each([
    { speaker: 'you' as const, name: 'you', tone: 'cyan' },
    { speaker: 'agent' as const, name: 'planner', tone: 'magenta' },
  ])('colours the $name speaker $tone', ({ speaker, name, tone }) => {
    const [line] = datedLines([message(speaker, name, 'Hello.')], WIDE);

    expect(line?.spans[0]).toMatchObject({ text: name.padEnd(12), tone });
    expect(lineText(line ?? { spans: [] })).toBe(`${name.padEnd(12)} 18:01  Hello.`);
  });

  it('indents body continuation lines to the text column', () => {
    const lines = datedLines([message('agent', 'planner', 'one two three four five six')], { ...WIDE, width: 30 });

    expect(texts(lines)).toEqual([
      'planner      18:01  one two',
      ' '.repeat(20) + 'three four',
      ' '.repeat(20) + 'five six',
    ]);

    expect(CHAT_TEXT_COLUMN).toBe(20);
  });

  it('folds two or more tool calls into one dim summary line', () => {
    const lines = datedLines([TOOLS], WIDE);

    expect(texts(lines)).toEqual([`${' '.repeat(13)}ran 2 tools (Bash x1, Edit x1)`]);

    expect(lines[0]?.spans.filter(piece => piece.text.trim().length > 0).every(piece => piece.tone === 'dim')).toBe(
      true
    );
  });

  it('shows each call on its own line when expanded, and a single call always', () => {
    expect(texts(datedLines([TOOLS], { ...WIDE, expandTools: true }))).toEqual([
      `${' '.repeat(13)}tool: Bash ls`,
      `${' '.repeat(13)}tool: Edit a.ts`,
    ]);

    expect(texts(datedLines([{ kind: 'tools', at: AT, calls: calls('Bash pnpm test') }], WIDE))).toEqual([
      `${' '.repeat(13)}tool: Bash pnpm test`,
    ]);
  });

  it('shows the duration of each timed call', () => {
    const timed: ChatBlock = {
      kind: 'tools',
      at: AT,
      calls: [{ kind: 'tool', text: 'Bash pnpm test', durationMs: 2400 }, ...calls('Edit a.ts')],
    };

    expect(texts(datedLines([timed], { ...WIDE, expandTools: true }))).toEqual([
      `${' '.repeat(13)}tool: Bash pnpm test (2.4s)`,
      `${' '.repeat(13)}tool: Edit a.ts`,
    ]);

    expect(texts(datedLines([timed], WIDE))).toEqual([`${' '.repeat(13)}ran 2 tools (Bash x1, Edit x1)`]);
  });

  it('renders the thinking marker', () => {
    const [line] = chatLines([{ kind: 'thinking', name: 'planner' }], WIDE);

    expect(lineText(line ?? { spans: [] })).toBe('planner      ... thinking');
    expect(line?.spans.find(piece => piece.text === '...')).toMatchObject({ tone: 'yellow', bold: true });
    expect(line?.spans.find(piece => piece.text === 'thinking')).toMatchObject({ tone: 'dim' });
  });

  it('wraps a failure in red without its escape sequences', () => {
    const lines = chatLines([{ kind: 'failure', text: 'The update failed: \u001B[2Jexit 2' }], { ...WIDE, width: 20 });

    expect(texts(lines)).toEqual(['The update failed:', 'exit 2']);
    expect(lines.flatMap(line => line.spans).every(piece => piece.tone === 'red')).toBe(true);
  });

  it('renders the body as markdown and keeps links', () => {
    const lines = datedLines([message('agent', 'planner', 'See `x` at https://example.com/x')], WIDE);

    expect(lineText(lines[0] ?? { spans: [] })).toBe('planner      18:01  See x at https://example.com/x');
    expect(lines[0]?.spans.find(piece => piece.url !== undefined)?.url).toBe('https://example.com/x');
  });

  it('drops the clock column when the width is narrow', () => {
    const [line] = datedLines([message('you', 'you', 'Hi.')], { ...WIDE, width: 25 });

    expect(lineText(line ?? { spans: [] })).toBe('you          Hi.');
  });

  const narrowCases: readonly { name: string; block: ChatBlock; width: number }[] = [
    { name: 'a long persona name', block: message('agent', 'a-very-long-persona-name', 'Hi.'), width: 40 },
    { name: 'a long tool call', block: { kind: 'tools', at: AT, calls: calls('Bash ' + 'x'.repeat(80)) }, width: 40 },
    { name: 'a divider', block: { kind: 'divider', stage: 'a-long-stage-name-here', at: AT }, width: 30 },
    { name: 'thinking', block: { kind: 'thinking', name: 'a-very-long-persona-name' }, width: 15 },
    { name: 'a failure', block: { kind: 'failure', text: 'it failed '.repeat(9) }, width: 15 },
    { name: 'a long message', block: message('you', 'you', 'word '.repeat(60)), width: 26 },
  ];

  it('shows a date line before the first block and on each day change', () => {
    const blocks: ChatBlock[] = [
      { kind: 'divider', stage: 'build', at: '2026-12-17T21:09:00.000Z' },
      { kind: 'message', speaker: 'agent', name: 'builder', at: '2026-12-17T21:09:30.000Z', text: 'Late.' },
      { kind: 'message', speaker: 'agent', name: 'builder', at: '2026-12-18T01:00:00.000Z', text: 'Early.' },
    ];

    const lines = chatLines(blocks, WIDE);

    expect(texts(lines)).toEqual([
      '2026-12-17',
      `--- build 21:09 ${'-'.repeat(64)}`,
      'builder      21:09  Late.',
      '2026-12-18',
      'builder      01:00  Early.',
    ]);

    expect([lines[0], lines[3]].flatMap(line => line?.spans ?? []).every(piece => piece.tone === 'dim')).toBe(true);
  });

  it.each([80, 25, 8])('keeps date lines within width %d', width => {
    const blocks: ChatBlock[] = [
      { kind: 'divider', stage: 'plan', at: AT },
      { kind: 'divider', stage: 'build', at: DAY_TWO },
    ];

    const lines = chatLines(blocks, { ...WIDE, width });

    expect(texts(lines).filter(text => /^\d{4}-/.test(text))).toEqual(
      ['2026-01-01', '2026-01-02'].map(day => day.slice(0, width))
    );

    expect(texts(lines).every(text => text.length <= width)).toBe(true);
  });

  it.each(narrowCases)('keeps $name within the width', ({ block, width }) => {
    const lines = chatLines([block], { ...WIDE, width });

    expect(lines.length).toBeGreaterThan(0);
    expect(texts(lines).every(text => text.length <= width)).toBe(true);
  });
});
