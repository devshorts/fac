import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { packageDefaultsDir } from '../init.js';

describe('README Quick start', () => {
  it('starts with fac init --onboard', () => {
    const readme = fs.readFileSync(path.join(path.dirname(packageDefaultsDir()), 'README.md'), 'utf8');
    const quickStart = readme.slice(readme.indexOf('## Quick start'));
    const [, block = '', prose = ''] = /```sh\n([\s\S]*?)```\n([\s\S]*?)\n## /.exec(quickStart) ?? [];
    const firstFacLine = block.split('\n').find(line => line.startsWith('fac '));

    expect(firstFacLine).toMatch(/^fac init --onboard/);
    expect(prose).toContain('.factory/');
    expect(prose).toContain('approve');
  });
});
