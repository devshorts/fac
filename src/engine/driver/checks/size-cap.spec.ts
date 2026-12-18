import { describe, expect, it } from 'vitest';

import type { SizeCap } from '../../../config/schema.js';

import { plannedSizeLines, sizeCapNote } from './size-cap.js';

const LINES: SizeCap = { file: 'sketch.md', maxLines: 600 };
const FILES: SizeCap = { file: 'sketch.md', maxFiles: 10 };
const BOTH: SizeCap = { file: 'sketch.md', maxFiles: 10, maxLines: 600 };
const SPLIT: SizeCap = { ...LINES, splitFiles: ['rest.md', 'last.md'] };

const APPROVING = 'Approving continues with the task as it is; reply to ask for a split or a smaller plan.';

const UNREADABLE_LINES =
  'The planned size is an unknown number of production lines; the cap is 600 production lines. ' +
  `sketch.md has no readable PLANNED_LINES line, which counts as over the cap. ${APPROVING}`;

function overLines(lines: number): string {
  return `The planned size is ${lines} production lines; the cap is 600 production lines. ${APPROVING}`;
}

function noteFor(cap: SizeCap, files: Record<string, string>): string | undefined {
  return sizeCapNote({ cap, readFile: name => files[name] });
}

describe('sizeCapNote', () => {
  it.each([
    { name: 'a plain line over the cap', sketch: 'PLANNED_LINES: 850', note: overLines(850) },
    { name: 'a size at the cap', sketch: 'PLANNED_LINES: 600', note: undefined },
    { name: 'a size one over the cap', sketch: 'PLANNED_LINES: 601', note: overLines(601) },
    { name: 'a size of zero', sketch: 'PLANNED_LINES: 0', note: undefined },
    {
      name: 'a line between other text',
      sketch: '## Estimate\n\nPLANNED_LINES: 850\n\n## Steps',
      note: overLines(850),
    },
    { name: 'a bold line', sketch: '**PLANNED_LINES: 850**', note: overLines(850) },
    { name: 'a bold name', sketch: '**PLANNED_LINES:** 850', note: overLines(850) },
    { name: 'a line in backticks', sketch: '`PLANNED_LINES: 850`', note: overLines(850) },
    { name: 'a list item', sketch: '- PLANNED_LINES: 850', note: overLines(850) },
    { name: 'a quoted line', sketch: '> PLANNED_LINES: 850', note: overLines(850) },
    { name: 'lower case', sketch: 'planned_lines: 850', note: overLines(850) },
    { name: 'CRLF line ends', sketch: 'PLANNED_LINES: 850\r\nMore text\r\n', note: overLines(850) },
    { name: 'the largest of repeated lines', sketch: 'PLANNED_LINES: 850\nPLANNED_LINES: 20', note: overLines(850) },
    { name: 'an empty file', sketch: '', note: UNREADABLE_LINES },
    { name: 'no number', sketch: 'PLANNED_LINES:\n850', note: UNREADABLE_LINES },
    { name: 'an approximate number', sketch: 'PLANNED_LINES: about 900', note: UNREADABLE_LINES },
    { name: 'a thousands separator', sketch: 'PLANNED_LINES: 1,200', note: UNREADABLE_LINES },
    { name: 'a range', sketch: 'PLANNED_LINES: 300-900', note: UNREADABLE_LINES },
    { name: 'a number followed by a word', sketch: 'PLANNED_LINES: 300 lines', note: UNREADABLE_LINES },
    { name: 'a line inside a sentence', sketch: 'We put PLANNED_LINES: 300', note: UNREADABLE_LINES },
  ])('reads $name', ({ sketch, note }) => {
    expect(noteFor(LINES, { 'sketch.md': sketch })).toBe(note);
  });

  it('counts a missing file as over the cap', () => {
    expect(noteFor(LINES, {})).toBe(UNREADABLE_LINES);
  });

  it('checks only the files when only maxFiles is set', () => {
    expect(noteFor(FILES, { 'sketch.md': 'PLANNED_FILES: 10\nPLANNED_LINES: 9000' })).toBeUndefined();

    expect(noteFor(FILES, { 'sketch.md': 'PLANNED_FILES: 12' })).toBe(
      `The planned size is 12 production files; the cap is 10 production files. ${APPROVING}`
    );
  });

  it('gives both sizes when one of two measures is over', () => {
    expect(noteFor(BOTH, { 'sketch.md': 'PLANNED_FILES: 12\nPLANNED_LINES: 300' })).toBe(
      'The planned size is 12 production files and 300 production lines; ' +
        `the cap is 10 production files and 600 production lines. ${APPROVING}`
    );
  });

  it('names the one unreadable measure beside a readable one', () => {
    expect(noteFor(BOTH, { 'sketch.md': 'PLANNED_FILES: 3' })).toBe(
      'The planned size is 3 production files and an unknown number of production lines; ' +
        'the cap is 10 production files and 600 production lines. ' +
        `sketch.md has no readable PLANNED_LINES line, which counts as over the cap. ${APPROVING}`
    );
  });

  it('names both unreadable measures', () => {
    expect(noteFor(BOTH, { 'sketch.md': 'Small.' })).toContain(
      'sketch.md has no readable PLANNED_FILES or PLANNED_LINES line, which counts as over the cap.'
    );
  });

  it('lets a split file with content lift the cap, also without a readable size', () => {
    expect(noteFor(SPLIT, { 'sketch.md': 'PLANNED_LINES: 850', 'last.md': '# The rest' })).toBeUndefined();
    expect(noteFor(SPLIT, { 'sketch.md': 'Big.', 'rest.md': '# The rest' })).toBeUndefined();
  });

  it('ignores blank split files', () => {
    expect(noteFor(SPLIT, { 'sketch.md': 'PLANNED_LINES: 850', 'rest.md': ' \n', 'last.md': '' })).toBe(overLines(850));
  });
});

describe('plannedSizeLines', () => {
  it('gives a line per capped measure, the cap and the split files', () => {
    const text = plannedSizeLines({ ...BOTH, splitFiles: ['rest.md', 'last.md'] }, '/tasks/T-001/sketch.md').join('\n');

    expect(text).toContain('/tasks/T-001/sketch.md');
    expect(text).toContain('PLANNED_FILES: <n>');
    expect(text).toContain('PLANNED_LINES: <n>');
    expect(text).toContain('10 production files and 600 production lines');
    expect(text).toContain('rest.md or last.md');
  });

  it('leaves out the measure without a cap and the split without split files', () => {
    const text = plannedSizeLines(LINES, '/tasks/T-001/sketch.md').join('\n');

    expect(text).not.toContain('PLANNED_FILES');
    expect(text).not.toContain('split');
  });

  it('shows no example that the check would read as a size', () => {
    const text = plannedSizeLines(BOTH, 'sketch.md').join('\n');

    expect(noteFor(BOTH, { 'sketch.md': text })).toContain('no readable PLANNED_FILES or PLANNED_LINES line');
  });
});
