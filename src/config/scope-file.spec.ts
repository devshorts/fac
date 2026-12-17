import { describe, expect, it, onTestFinished } from 'vitest';

import { SCOPE_FOLDERS, ScopeFixture } from '../testing/scope-fixture.js';
import { TempRepo } from '../testing/temp-repo.js';
import { FactoryConfigError } from './loader.js';
import { CONTEXT_FILE_MAX_BYTES, loadScope } from './scope-file.js';

const FOLDER = SCOPE_FOLDERS.inner;
const FILE = `${FOLDER}/.factory/scope.yaml`;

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
    loadScope(repo.root, FOLDER);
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

    expect(loadScope(repo.root, FOLDER)).toEqual({
      folder: FOLDER,
      checks: ['make test', 'make lint'],
      contextDocs: [{ name: `${FOLDER}/docs/ledger.md`, content: '# Ledger\n' }],
    });
  });

  it('treats both keys as optional', () => {
    const repo = repoWith(ScopeFixture.rawFile(FOLDER, '{}\n'));

    expect(loadScope(repo.root, FOLDER)).toEqual({ folder: FOLDER, checks: [], contextDocs: [] });
  });

  it.each(['personas', 'gate', 'stages', 'maxParallel', 'merge', 'deploy', 'review', 'chekcs'])(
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
