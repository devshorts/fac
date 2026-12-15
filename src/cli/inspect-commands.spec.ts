import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../testing/shipped-config.js';
import { formatWorkflow } from './inspect-commands.js';

describe('formatWorkflow', () => {
  it('shows where each shipped stage fails back to', () => {
    const lines = formatWorkflow(ShippedConfig.load()).split('\n');

    const line = (prefix: string) => lines.find((candidate) => candidate.startsWith(prefix)) ?? '';
    expect(lines[0]).toContain('ON FAIL');
    expect(line('merge')).toContain('build (max 1)');
    expect(line('review')).toContain('build (max 2)');
    expect(line('plan ')).toContain(' - ');
  });
});
