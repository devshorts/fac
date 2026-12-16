import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { packageDefaultsDir } from '../config/init.js';
import { loadFactoryConfig } from '../config/loader.js';
import { onboardWorkflow } from '../engine/task-workflow.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { ShippedConfig } from '../testing/shipped-config.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { formatPersonas, formatWorkflow } from './inspect-commands.js';

describe('formatWorkflow', () => {
  it('shows where each shipped stage fails back to', () => {
    const lines = formatWorkflow(ShippedConfig.load()).split('\n');

    const line = (prefix: string) => lines.find(candidate => candidate.startsWith(prefix)) ?? '';
    expect(lines[0]).toContain('ON FAIL');
    expect(line('merge')).toContain('build (max 1)');
    expect(line('review')).toContain('build (max 1)');
    expect(line('structure')).toContain('build (max 1)');
    expect(line('plan ')).toContain(' - ');
  });

  it('names the apply-onboarding and trial-checks actions of the onboarding workflow', () => {
    const shipped = ShippedConfig.load();

    const lines = formatWorkflow({ ...shipped, workflow: onboardWorkflow(shipped.workflow) }).split('\n');

    expect(lines.find(candidate => candidate.startsWith('apply'))).toContain('apply-onboarding');

    expect(lines.find(candidate => candidate.startsWith('trial-checks'))).toMatch(
      /^trial-checks\s+trial-checks\s+auto\s/
    );
  });
});

describe('formatWorkflow with several personas in a stage', () => {
  it('lists every persona with its sizes, and the loop', () => {
    const tasting = new TastingWorkflow({ entries: { salt: { sizes: ['medium', 'large'] } } });

    const rows = formatWorkflow(tasting.config())
      .split('\n')
      .map(line => line.split(/\s{2,}/));

    expect(rows[2]).toEqual([
      'taste',
      'personas salt [medium, large], heat, sour',
      'auto',
      'cook (max 1)',
      'Taste the dish',
    ]);

    expect(rows[1]?.[1]).toBe('persona chef');
  });
});

describe('formatPersonas', () => {
  it('lists structure-reviewer for this repo', () => {
    const config = loadFactoryConfig(new FactoryPaths(path.dirname(packageDefaultsDir())));

    const lines = formatPersonas(config).split('\n');

    expect(lines.some(line => line.startsWith('structure-reviewer'))).toBe(true);
  });
});
