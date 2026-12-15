import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { packageDefaultsDir } from '../config/init.js';
import { helpLines } from './help-overlay.js';
import { REORDER_TERMINAL_NOTE } from './key-bindings.js';
import { lineText } from './text/styled-text.js';

describe('README', () => {
  it('repeats the reorder terminal note from the ? overlay verbatim', () => {
    const readme = fs.readFileSync(path.join(path.dirname(packageDefaultsDir()), 'README.md'), 'utf8');

    expect(readme).toContain(REORDER_TERMINAL_NOTE);
  });
});

describe('helpLines', () => {
  it('lists the divider keys', () => {
    const text = helpLines(100).map(lineText);

    expect(text.some((line) => line.startsWith('<') && line.includes('Narrow the task list'))).toBe(true);
    expect(text.some((line) => line.startsWith('>') && line.includes('Widen the task list'))).toBe(true);
    expect(text.some((line) => line.startsWith('=') && line.includes('default split'))).toBe(true);
  });

  it('lists the dashboard pane keys and the prompt section', () => {
    const text = helpLines(100).map(lineText).join('\n');

    expect(text).toMatch(/^m +Type a message to the selected task in the detail pane$/m);
    expect(text).toMatch(/^i +Show or hide branch, worktree, session and resume in the pane$/m);
    expect(text).toMatch(/^u +Count the changed files and lines of the selected task again$/m);
    expect(text).toContain('In the task list: prompt');
    expect(text).toMatch(/^esc +Leave the prompt; the draft stays$/m);
  });

  it('lists n and the new-task form keys', () => {
    const text = helpLines(100).map(lineText);
    const section = text.slice(text.indexOf('In the new-task form'));

    expect(text.some((line) => /^n +New task: title, brief, size and start, one step at a time$/.test(line))).toBe(true);
    expect(section.slice(1, 6).map((line) => line.split(/ {2,}/)[0])).toEqual(['enter', 'left/h', 'right/l', 'enter', 'esc']);
  });
});
