import { describe, expect, it, onTestFinished } from 'vitest';

import { FactoryConfigError } from '../../config/loader.js';
import { processEnvironment } from '../../env/process.environment.js';
import { SCOPE_FOLDERS, SCOPE_HOOKS, ScopeFixture } from '../../testing/scope-fixture.js';
import { TempRepo } from '../../testing/temp-repo.js';
import { FactoryApp } from './factory-app.js';

const { inner } = SCOPE_FOLDERS;
const { early, late } = SCOPE_HOOKS;

/** A repo whose workflow declares the early hook point, with `files` committed. */
function repoWith(files: Record<string, string>): TempRepo {
  const repo = TempRepo.create({
    workflow: {
      stages: [
        { name: 'build', description: 'Build', run: 'true' },
        { name: early, description: 'Scope steps', hook: true },
      ],
    },
    personas: [],
  });

  onTestFinished(() => {
    repo.remove();
  });

  repo.commitIn(repo.root, { files, message: 'add a scope' });

  return repo;
}

function open(repo: TempRepo): FactoryApp {
  return FactoryApp.open(repo.root, { cliArgv: ['fac'], environment: processEnvironment() });
}

describe('FactoryApp.open with scope steps', () => {
  it('opens when every step names a declared hook point', () => {
    const repo = repoWith(ScopeFixture.files(inner, { steps: [{ hook: early, run: 'true' }] }));

    expect(open(repo).config.workflow.stages).toHaveLength(2);
  });

  it('rejects a committed step at an undeclared hook point and names the file, the step and the hook', () => {
    const repo = repoWith(ScopeFixture.files(inner, { steps: [{ hook: late, run: 'true' }] }));

    expect(() => open(repo)).toThrow(FactoryConfigError);

    expect(() => open(repo)).toThrow(
      `${inner}/.factory/scope.yaml steps.0.hook: hook point "${late}" is not declared in the workflow`
    );

    expect(() => open(repo)).toThrow(/^Invalid scope steps/);
  });
});
