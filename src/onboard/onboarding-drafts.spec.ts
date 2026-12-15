import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { OnboardingDrafts } from './onboarding-drafts.js';

const PERSONAS = new Set(['builder', 'reviewer', 'onboarder']);

describe('OnboardingDrafts', () => {
  let root: string;
  let paths: FactoryPaths;
  let drafts: OnboardingDrafts;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-drafts-')));
    paths = new FactoryPaths(root);
    drafts = new OnboardingDrafts({ paths, taskId: 'T-001', personaNames: PERSONAS });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function draftsDir(): string {
    return path.join(paths.taskDir('T-001'), 'drafts');
  }

  function writeDraft(relative: string, content = 'draft'): void {
    const file = path.join(draftsDir(), relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  it('returns no files when drafts/ does not exist', () => {
    expect(drafts.files()).toEqual([]);
  });

  it('lists context docs and local notes of loaded personas with their live paths', () => {
    writeDraft('context/repo.md');
    writeDraft('personas/builder.local.md');

    expect(drafts.files()).toEqual([
      {
        file: 'context/repo.md',
        draftPath: path.join(draftsDir(), 'context/repo.md'),
        livePath: path.join(paths.contextDir, 'repo.md'),
      },
      {
        file: 'personas/builder.local.md',
        draftPath: path.join(draftsDir(), 'personas/builder.local.md'),
        livePath: path.join(paths.personasDir, 'builder.local.md'),
      },
    ]);
  });

  it.each([
    'context/readme.md',
    'context/README.md',
    'context/Repo.md',
    'context/repo.txt',
    'personas/nobody.local.md',
    'personas/onboarder.local.md',
    'personas/builder.yaml',
    'notes.md',
    'other/repo.md',
    'context/nested/repo.md',
  ])('rejects %s', (relative) => {
    writeDraft('context/ok.md');
    writeDraft(relative);

    expect(() => drafts.files()).toThrow(FactoryError);
    expect(() => drafts.files()).toThrow(relative.split('/').slice(0, 2).join('/'));
  });

  it('rejects a symlinked draft and names every disallowed entry', () => {
    writeDraft('context/ok.md');
    fs.symlinkSync(path.join(root, 'outside.md'), path.join(draftsDir(), 'context', 'linked.md'));
    writeDraft('personas/nobody.local.md');

    expect(() => drafts.files()).toThrow(
      'drafts/ holds files fac does not write: context/linked.md, personas/nobody.local.md',
    );
  });
});
