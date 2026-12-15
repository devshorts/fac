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
});
