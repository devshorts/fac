import { minimatch } from 'minimatch';
import { expect, it } from 'vitest';

import { rootedFactoryTrigger } from './factory-trigger.js';

it('only forces a full suite for factory files inside the current checkout', () => {
  const root = '/repo/.factory/worktrees/T-174';
  const trigger = rootedFactoryTrigger(root);

  expect(minimatch(`${root}/src/config/loader.ts`, trigger, { dot: true })).toBe(false);
  expect(minimatch(`${root}/.factory/factory.yaml`, trigger, { dot: true })).toBe(true);
});
