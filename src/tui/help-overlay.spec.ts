import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { packageDefaultsDir } from '../config/init.js';
import { REORDER_TERMINAL_NOTE } from './key-bindings.js';

describe('README', () => {
  it('repeats the reorder terminal note from the ? overlay verbatim', () => {
    const readme = fs.readFileSync(path.join(path.dirname(packageDefaultsDir()), 'README.md'), 'utf8');

    expect(readme).toContain(REORDER_TERMINAL_NOTE);
  });
});
