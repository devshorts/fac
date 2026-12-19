import { describe, expect, it } from 'vitest';

import type { Scope, ScopeStep } from '../../../config/scopes/scope-file.js';

import { SCOPE_FOLDERS, SCOPE_HOOKS } from '../../../testing/scope-fixture.js';
import { hookRuns, hookStepLabel } from './driver-hook-steps.js';

const { outer, inner, unrelated } = SCOPE_FOLDERS;
const { early, late } = SCOPE_HOOKS;

function scope(folder: string, steps: readonly ScopeStep[]): Scope {
  return { folder, checks: [], contextDocs: [], steps };
}

describe('hookRuns', () => {
  it('keeps parents first and runs a shared persona once, with every scope that names it', () => {
    const outerScope = scope(outer, [
      { hook: late, run: 'make outer' },
      { hook: late, persona: 'critic' },
      { hook: early, run: 'make early' },
    ]);

    const innerScope = scope(inner, [
      { hook: late, persona: 'critic' },
      { hook: late, run: 'make outer' },
    ]);

    expect(hookRuns(late, [outerScope, innerScope, scope(unrelated, [])])).toEqual([
      { kind: 'command', folders: [outer], command: 'make outer' },
      { kind: 'persona', folders: [outer, inner], persona: 'critic', scopes: [outerScope, innerScope] },
      { kind: 'command', folders: [inner], command: 'make outer' },
    ]);
  });

  it('is empty when no scope has a step at the hook', () => {
    expect(hookRuns(early, [scope(outer, [{ hook: late, run: 'true' }])])).toEqual([]);
  });
});

describe('hookStepLabel', () => {
  it('names the folders and the hook point', () => {
    expect(hookStepLabel([inner], late)).toBe(`${inner} at ${late}`);
    expect(hookStepLabel([outer, inner], late)).toBe(`${outer}, ${inner} at ${late}`);
  });
});
