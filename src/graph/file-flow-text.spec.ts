import { describe, expect, it } from 'vitest';

import { GraphFixtures } from '../testing/graph-fixtures.js';
import { ShippedConfig } from '../testing/shipped-config.js';
import { fileFlowTextLines, formatFileFlowText } from './file-flow-text.js';
import { buildFileFlow, type FileFlow } from './file-flow.js';

function shippedFlow(size?: 'small'): FileFlow {
  const config = ShippedConfig.load();

  return buildFileFlow({ workflow: config.workflow, personas: config.personas, size });
}

/** The lines of one section, heading excluded. */
function section(text: string, heading: 'By file' | 'By stage'): string[] {
  const lines = text.split('\n');
  const start = lines.indexOf(heading) + 1;
  const end = lines.indexOf('', start);

  return lines.slice(start, end === -1 ? undefined : end);
}

/** A node line and the lines of its subtree, which are indented below it. */
function subtree(lines: readonly string[], fragment: string): string[] {
  const start = lines.findIndex(line => line.includes(fragment));
  if (start === -1) {
    return [];
  }
  const end = lines.findIndex((line, index) => index > start && /^[\u251c\u2514]/.test(line));

  return lines.slice(start, end === -1 ? undefined : end);
}

describe('formatFileFlowText', () => {
  it('draws the shipped workflow by stage and by file', async () => {
    const text = formatFileFlowText(shippedFlow());

    await expect(text).toMatchFileSnapshot('./__snapshots__/file-flow-text.shipped.txt');
    expect(text.split('\n')[0]).toBe('By stage');
    expect(text).toContain('\n\nBy file\n');
  });

  it('uses box-drawing connectors', () => {
    const text = formatFileFlowText(shippedFlow());

    expect(text).toContain('\u251c\u2500\u2500 ');
    expect(text).toContain('\u2514\u2500\u2500 ');
    expect(text).toContain('\u2502   ');
    expect(text).not.toContain('+--');
  });

  it('shows each stage with its runner and command stages without branches', () => {
    const stages = section(formatFileFlowText(shippedFlow()), 'By stage');

    expect(stages[0]).toBe('\u251c\u2500\u2500 intake  intake (claude sonnet)');
    expect(subtree(stages, '\u2500 pr ')).toEqual(['\u251c\u2500\u2500 pr  command']);
    expect(subtree(stages, '\u2500 cleanup')).toEqual(['\u2514\u2500\u2500 cleanup  cleanup']);

    expect(subtree(stages, '\u2500 plan-review ')).toEqual([
      '\u251c\u2500\u2500 plan-review  plan-critic (agy gemini-4-hydrogen-high)',
      '\u2502   \u251c\u2500\u2500 reads',
      '\u2502   \u2502   \u251c\u2500\u2500 brief.md',
      '\u2502   \u2502   \u2514\u2500\u2500 plan.md',
      '\u2502   \u2514\u2500\u2500 writes',
      '\u2502       \u2514\u2500\u2500 plan-review.md',
    ]);
  });

  it('annotates loop-backs on the reading stage', () => {
    const build = subtree(section(formatFileFlowText(shippedFlow()), 'By stage'), '\u2500 build ');

    expect(build.slice(-2)).toEqual([
      '\u2502       \u251c\u2500\u2500 review.md   <- loop-back: review.md -> build',
      '\u2502       \u2514\u2500\u2500 structure.md   <- loop-back: structure.md -> build',
    ]);
  });

  it('lists fac first among the writers of brief.md and labels ci.md unread', () => {
    const files = section(formatFileFlowText(shippedFlow()), 'By file');

    expect(subtree(files, '\u2500 brief.md')[1]).toBe('\u2502   \u251c\u2500\u2500 written by: fac, intake');

    expect(subtree(files, '\u2500 ci.md')).toEqual([
      '\u2514\u2500\u2500 ci.md',
      '    \u251c\u2500\u2500 written by: ci',
      '    \u2514\u2500\u2500 unread',
    ]);
  });

  it('tags finding lines as highlight', () => {
    const lines = fileFlowTextLines(shippedFlow());

    const highlighted = lines.filter(line => line.tone === 'highlight').map(line => line.text);

    expect(highlighted).toEqual([
      '\u2502       \u251c\u2500\u2500 review.md   <- loop-back: review.md -> build',
      '\u2502       \u2514\u2500\u2500 structure.md   <- loop-back: structure.md -> build',
      '    \u2514\u2500\u2500 unread',
    ]);
  });

  it('with size small shows only lane stages and omits empty branches', async () => {
    const text = formatFileFlowText(shippedFlow('small'));

    await expect(text).toMatchFileSnapshot('./__snapshots__/file-flow-text.small.txt');
    expect(text).not.toContain('plan-review');

    expect(subtree(section(text, 'By file'), '\u2500 plan.md')).toEqual([
      '\u251c\u2500\u2500 plan.md',
      '\u2502   \u2514\u2500\u2500 read by: build, review, ci',
    ]);
  });

  it('flags a file read before any stage writes it', async () => {
    const text = formatFileFlowText(buildFileFlow(GraphFixtures.files().notesOnly));

    await expect(text).toMatchFileSnapshot('./__snapshots__/file-flow-text.notes-only.txt');
    expect(text).toContain('notes.md   <- read-before-write: no stage writes notes.md');
  });
});
