import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { stageFitsSize } from '../engine/workflow/stage-skip.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { requiredValue } from '../testing/required-value.js';
import { packageDefaultsDir } from './init.js';
import { loadFactoryConfig } from './loader.js';
import { personaEntries, runLimitsOf, type TaskSize } from './schema.js';

const REPO_ROOT = path.dirname(packageDefaultsDir());

describe("this repo's own .factory/factory.yaml", () => {
  it('publishes before review so checks run during review and repairs return to build', () => {
    const { workflow, personas } = loadFactoryConfig(new FactoryPaths(REPO_ROOT));

    const names = workflow.stages.map(stage => stage.name);

    expect(names.slice(names.indexOf('build'), names.indexOf('merge') + 1)).toEqual([
      'build',
      'pr',
      'review',
      'ci',
      'merge',
    ]);

    expect(workflow.stages.find(stage => stage.name === 'ci')).toMatchObject({ onFail: 'build' });
    expect(personas.get('reviewer')?.writes).toEqual(['review.md']);
    expect(personas.get('ci-shepherd')?.permissions).toBe('task-files');
    expect(personas.get('intake')?.prompt).toContain('localized fix');
  });

  it('sets vars.check to the changed-only check and the build', () => {
    const config = loadFactoryConfig(new FactoryPaths(REPO_ROOT));

    expect(config.workflow.vars.check).toBe('pnpm check:changed && pnpm build');
  });

  it('keeps the ci and merge gates automatic', () => {
    const { stages } = loadFactoryConfig(new FactoryPaths(REPO_ROOT)).workflow;

    expect(stages.find(stage => stage.name === 'ci')?.gate).toBe('auto');
    expect(stages.find(stage => stage.name === 'merge')?.gate).toBe('auto');
  });

  it('reviews structure and code in one stage, structure only for medium and large tasks', () => {
    const { stages } = loadFactoryConfig(new FactoryPaths(REPO_ROOT)).workflow;

    const review = requiredValue(
      stages.find(stage => stage.name === 'review'),
      'review stage'
    );

    const personasFor = (value: TaskSize) =>
      personaEntries(review)
        .filter(entry => stageFitsSize(entry, { size: { value, source: 'given' } }))
        .map(entry => entry.persona);

    expect(stages.map(stage => stage.name)).not.toContain('structure');
    expect(review).toMatchObject({ onFail: 'build', maxLoops: 1 });
    expect(personasFor('small')).toEqual(['reviewer']);
    expect(personasFor('medium')).toEqual(['structure-reviewer', 'reviewer']);
    expect(personasFor('large')).toEqual(['structure-reviewer', 'reviewer']);
  });

  it('skips intake when the size is set', () => {
    const { stages } = loadFactoryConfig(new FactoryPaths(REPO_ROOT)).workflow;

    expect(stages.find(stage => stage.name === 'intake')?.skipWhen).toBe('sizeSet');
  });

  it('runs intake and brief updates on claude', () => {
    const { personas } = loadFactoryConfig(new FactoryPaths(REPO_ROOT));

    for (const name of ['intake', 'brief-editor']) {
      expect(personas.get(name)?.runner).toBe('claude');
    }
  });

  it('sets the spend and time limits', () => {
    const { workflow } = loadFactoryConfig(new FactoryPaths(REPO_ROOT));

    expect(workflow.limits).toEqual({ run: { maxCostUsd: 10, maxMinutes: 60 }, task: { maxCostUsd: 50 } });
    expect(runLimitsOf(workflow, 'build')).toEqual({ maxCostUsd: 20, maxMinutes: 120 });
    expect(runLimitsOf(workflow, 'review')).toEqual({ maxCostUsd: 10, maxMinutes: 60 });
  });

  it('documents briefPersona', () => {
    const text = fs.readFileSync(path.join(REPO_ROOT, '.factory', 'factory.yaml'), 'utf8');
    const header = text.slice(0, text.search(/^[^#\s]/m));

    expect(header).toContain('briefPersona');
    expect(header).toContain('brief-editor');
  });

  it('documents maxParallel', () => {
    const text = fs.readFileSync(path.join(REPO_ROOT, '.factory', 'factory.yaml'), 'utf8');

    expect(text).toContain(
      '# maxParallel: how many tasks may be at work at once, each with one or more agents; fac starts queued tasks\n' +
        '# up to this cap (default 3).'
    );

    expect(text).toMatch(/^maxParallel: [1-9]\d*$/m);
  });
});
