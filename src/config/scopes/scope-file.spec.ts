import { describe, expect, it, onTestFinished } from 'vitest';

import { processEnvironment } from '../../env/process.environment.js';
import { CliGitService } from '../../git/cli-git-service.js';
import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { SCOPE_FOLDERS, SCOPE_HOOKS, ScopeFixture } from '../../testing/scope-fixture.js';
import { TempRepo } from '../../testing/temp-repo.js';
import { FactoryConfigError } from '../loader.js';
import { WorkflowSchema } from '../schema.js';
import {
  assertScopeStepsDeclared,
  CONTEXT_FILE_MAX_BYTES,
  loadScope,
  type Scope,
  scopeStepConfigIssues,
  type ScopeStepRules,
  unreviewedScopeError,
} from './scope-file.js';

const FOLDER = SCOPE_FOLDERS.inner;
const FILE = `${FOLDER}/.factory/scope.yaml`;
const { early, late } = SCOPE_HOOKS;

const RULES: ScopeStepRules = {
  hookPoints: new Set([early, late]),
  personas: new Map([
    ['critic', { permissions: 'task-files' }],
    ['builder', { permissions: 'full' }],
  ]),
};

/** A repo, deleted when the test ends, with `files` in it. */
function repoWith(files: Readonly<Record<string, Uint8Array | string>>): TempRepo {
  const repo = TempRepo.createUninitialized({ 'README.md': 'hello\n' });

  onTestFinished(() => {
    repo.remove();
  });

  for (const [name, content] of Object.entries(files)) {
    repo.writeFile(name, content);
  }

  return repo;
}

function loadError(files: Readonly<Record<string, Uint8Array | string>>): FactoryConfigError {
  const repo = repoWith(files);
  try {
    loadScope(repo.root, FOLDER, RULES);
  } catch (error) {
    if (error instanceof FactoryConfigError) {
      return error;
    }
    throw error;
  }

  throw new Error('loadScope did not throw');
}

describe('loadScope', () => {
  it('reads the checks and the context files, named from the repo root', () => {
    const repo = repoWith(
      ScopeFixture.files(FOLDER, { checks: ['make test', 'make lint'], docs: { './docs/ledger.md': '# Ledger\n' } })
    );

    expect(loadScope(repo.root, FOLDER, RULES)).toEqual({
      folder: FOLDER,
      checks: ['make test', 'make lint'],
      contextDocs: [{ name: `${FOLDER}/docs/ledger.md`, content: '# Ledger\n' }],
      steps: [],
    });
  });

  it('treats every key as optional', () => {
    const repo = repoWith(ScopeFixture.rawFile(FOLDER, '{}\n'));

    expect(loadScope(repo.root, FOLDER, RULES)).toEqual({ folder: FOLDER, checks: [], contextDocs: [], steps: [] });
  });

  it('reads the review notes', () => {
    const repo = repoWith(ScopeFixture.files(FOLDER, { review: '- Amounts use integer cents.\n' }));

    expect(loadScope(repo.root, FOLDER, RULES).review).toBe('- Amounts use integer cents.');
  });

  it.each(['""', '"   "'])('rejects review notes %s', notes => {
    const error = loadError(ScopeFixture.rawFile(FOLDER, `review: ${notes}\n`));

    expect(error.issues).toMatchObject([{ file: FILE, path: 'review' }]);
  });

  it('loads command and persona steps', () => {
    const steps = [
      { hook: early, run: 'make contract' },
      { hook: late, persona: 'critic' },
    ];

    const repo = repoWith(ScopeFixture.files(FOLDER, { steps }));

    expect(loadScope(repo.root, FOLDER, RULES).steps).toEqual(steps);
  });

  it('rejects a step at a hook point the workflow does not declare', () => {
    const error = loadError(ScopeFixture.files(FOLDER, { steps: [{ hook: 'nowhere', run: 'true' }] }));

    expect(error.issues).toEqual([
      {
        file: FILE,
        path: 'steps.0.hook',
        message: `hook point "nowhere" is not declared in the workflow; declared: ${early}, ${late}`,
      },
    ]);
  });

  it('says when the workflow declares no hook point', () => {
    const repo = repoWith(ScopeFixture.files(FOLDER, { steps: [{ hook: early, run: 'true' }] }));

    expect(() => loadScope(repo.root, FOLDER, { ...RULES, hookPoints: new Set() })).toThrow(
      `hook point "${early}" is not declared in the workflow; it declares none`
    );
  });

  it.each([
    { persona: 'ghost', message: 'unknown persona "ghost"' },
    { persona: 'builder', message: 'persona "builder" has permissions: full; scope steps share the worktree' },
  ])('rejects persona $persona', ({ persona, message }) => {
    const error = loadError(ScopeFixture.files(FOLDER, { steps: [{ hook: early, persona }] }));

    expect(error.issues).toEqual([{ file: FILE, path: 'steps.0.persona', message }]);
  });

  it('rejects a step with both run and persona, or neither', () => {
    const error = loadError(
      ScopeFixture.rawFile(FOLDER, `steps:\n  - hook: ${early}\n    run: x\n    persona: critic\n  - hook: ${early}\n`)
    );

    expect(error.issues.map(issue => issue.path)).toEqual(['steps.0', 'steps.1']);
  });

  it.each(['personas', 'gate', 'stages', 'hooks', 'maxParallel', 'merge', 'deploy', 'chekcs'])(
    'rejects %s and names the file',
    key => {
      const error = loadError(ScopeFixture.rawFile(FOLDER, `${key}: x\n`));

      expect(error.message).toBe(`Invalid scope file (1 problem):\n  ${FILE}: Unrecognized key: "${key}"`);
    }
  );

  it.each([
    { doc: 'no.md', message: `no such file: ${FOLDER}/no.md` },
    { doc: 'docs', message: `no such file: ${FOLDER}/docs` },
    { doc: '../x.md', message: 'must be a path inside the scope folder' },
    { doc: 'docs/../../x.md', message: 'must be a path inside the scope folder' },
    { doc: '/etc/hosts', message: 'must be a path inside the scope folder' },
  ])('names the file when the context doc is $doc', ({ doc, message }) => {
    const error = loadError({
      ...ScopeFixture.rawFile(FOLDER, `context: [${doc}]\n`),
      [`${FOLDER}/docs/real.md`]: 'real\n',
    });

    expect(error.message).toBe(`Invalid scope file (1 problem):\n  ${FILE} context.0: ${message}`);
  });

  it('rejects a context doc that is not UTF-8 or over 64 KiB', () => {
    const error = loadError({
      ...ScopeFixture.rawFile(FOLDER, 'context: [binary.md, big.md, fits.md]\n'),
      [`${FOLDER}/binary.md`]: Buffer.from([0xff, 0xfe, 0x00]),
      [`${FOLDER}/big.md`]: 'x'.repeat(CONTEXT_FILE_MAX_BYTES + 1),
      [`${FOLDER}/fits.md`]: 'x'.repeat(CONTEXT_FILE_MAX_BYTES),
    });

    expect(error.issues).toEqual([
      { file: FILE, path: 'context.0', message: `not UTF-8 text: ${FOLDER}/binary.md` },
      { file: FILE, path: 'context.1', message: `over 64 KiB: ${FOLDER}/big.md` },
    ]);
  });

  it('rejects a blank check', () => {
    const error = loadError(ScopeFixture.rawFile(FOLDER, 'checks: ["  "]\n'));

    expect(error.issues).toMatchObject([{ file: FILE, path: 'checks.0' }]);
  });

  it('rejects YAML that does not parse', () => {
    const error = loadError(ScopeFixture.rawFile(FOLDER, 'checks: [\n'));

    expect(error.message).toContain(`${FILE}: invalid YAML:`);
  });
});

describe('scopeStepConfigIssues', () => {
  it('reports the steps of every file that name an undeclared hook point', () => {
    const repo = repoWith({
      ...ScopeFixture.files(FOLDER, {
        steps: [
          { hook: early, run: 'true' },
          { hook: 'nowhere', run: 'true' },
        ],
      }),
      ...ScopeFixture.files(SCOPE_FOLDERS.unrelated, { steps: [{ hook: early, persona: 'ghost' }] }),
    });

    const issues = scopeStepConfigIssues({
      checkout: repo.root,
      folders: [FOLDER, SCOPE_FOLDERS.unrelated],
      rules: RULES,
    });

    expect(issues).toEqual([
      expect.objectContaining({ file: FILE, path: 'steps.1.hook' }),
      {
        file: `${SCOPE_FOLDERS.unrelated}/.factory/scope.yaml`,
        path: 'steps.0.persona',
        message: 'unknown persona "ghost"',
      },
    ]);
  });

  it('leaves every other problem of a file to the task that loads it', () => {
    const repo = repoWith({
      ...ScopeFixture.rawFile(
        FOLDER,
        `chekcs: [x]\ncontext: [missing.md]\nsteps:\n  - hook: ${early}\n    run: true\n`
      ),
      ...ScopeFixture.rawFile(SCOPE_FOLDERS.unrelated, 'steps: [\n'),
      ...ScopeFixture.rawFile(SCOPE_FOLDERS.sibling, 'steps:\n  - hook: nowhere\n'),
    });

    const issues = scopeStepConfigIssues({
      checkout: repo.root,
      folders: [FOLDER, SCOPE_FOLDERS.unrelated, SCOPE_FOLDERS.sibling],
      rules: RULES,
    });

    expect(issues).toEqual([]);
  });
});

describe('assertScopeStepsDeclared', () => {
  const config = {
    workflow: EngineFixtures.workflow({ stages: [{ name: early, description: 'Scope steps', hook: true }] }),
    personas: new Map(),
  };

  function assertIn(repo: TempRepo): void {
    assertScopeStepsDeclared({ git: new CliGitService(processEnvironment()), checkout: repo.root, config });
  }

  it('passes when every step names a declared hook point', () => {
    const repo = repoWith(ScopeFixture.files(FOLDER, { steps: [{ hook: early, run: 'true' }] }));

    expect(() => {
      assertIn(repo);
    }).not.toThrow();
  });

  it('throws the issues of every scope file under one heading', () => {
    const repo = repoWith(ScopeFixture.files(FOLDER, { steps: [{ hook: late, run: 'true' }] }));

    expect(() => {
      assertIn(repo);
    }).toThrow(
      new FactoryConfigError(
        [
          {
            file: FILE,
            path: 'steps.0.hook',
            message: `hook point "${late}" is not declared in the workflow; declared: ${early}`,
          },
        ],
        'Invalid scope steps'
      )
    );
  });
});

describe('unreviewedScopeError', () => {
  const review = { name: 'review', description: 'Review' };
  const reviewed: Scope = { folder: FOLDER, checks: [], contextDocs: [], steps: [], review: 'Check the cents.' };
  const plain: Scope = { folder: SCOPE_FOLDERS.unrelated, checks: [], contextDocs: [], steps: [] };

  it('names the scope file and perScope when no entry has perScope', () => {
    const workflow = WorkflowSchema.parse({ stages: [{ ...review, personas: [{ persona: 'critic' }] }] });

    const error = unreviewedScopeError(workflow, [plain, reviewed]);

    expect(error?.files).toEqual([FILE]);

    expect(error?.issues).toEqual([
      {
        file: FILE,
        path: 'review',
        message:
          'review needs a persona entry with perScope in factory.yaml; add perScope: { writes: [review.md] } to the reviewer',
      },
    ]);
  });

  it('finds nothing when an entry has perScope or no scope has review notes', () => {
    const perScope = { persona: 'critic', perScope: { writes: ['review.md'] } };
    const workflow = WorkflowSchema.parse({ stages: [{ ...review, personas: [perScope] }] });
    const without = WorkflowSchema.parse({ stages: [{ ...review, personas: [{ persona: 'critic' }] }] });

    expect(unreviewedScopeError(workflow, [reviewed])).toBeUndefined();
    expect(unreviewedScopeError(without, [plain])).toBeUndefined();
  });
});
