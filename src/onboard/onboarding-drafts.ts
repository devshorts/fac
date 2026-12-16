import fs from 'node:fs';
import path from 'node:path';

import type { FactoryPaths } from '../paths/factory-paths.js';

import { FactoryError } from '../engine/errors.js';
import { ONBOARDER_PERSONA, ONBOARDING_FILES } from './onboarding-files.js';

export interface DraftFile {
  /** Relative to .factory/, e.g. "personas/builder.local.md". */
  file: string;
  /** Absolute path in the task folder's drafts/. */
  draftPath: string;
  /** Absolute path in the main checkout's .factory/. */
  livePath: string;
}

export interface OnboardingDraftsDeps {
  paths: FactoryPaths;
  taskId: string;
  personaNames: ReadonlySet<string>;
}

const CONTEXT_DOC = /^[a-z0-9][a-z0-9-]*\.md$/;
/** context/README.md is for humans; compared case-insensitively so a case-insensitive disk cannot overwrite it. */
const CONTEXT_README = 'readme.md';
const LOCAL_NOTE = /^(.+)\.local\.md$/;

/**
 * The drafts/ folder an onboarder wrote. Allowed: regular files context/<[a-z0-9][a-z0-9-]*>.md other than readme.md,
 * and personas/<name>.local.md for a loaded persona other than the onboarder. Everything else is rejected.
 */
export class OnboardingDrafts {
  constructor(private readonly deps: OnboardingDraftsDeps) {}

  /** [] when drafts/ does not exist. Throws FactoryError naming every disallowed entry. */
  files(): DraftFile[] {
    const root = path.join(this.deps.paths.taskDir(this.deps.taskId), ONBOARDING_FILES.drafts);
    if (!fs.existsSync(root)) {
      return [];
    }

    const allowed: DraftFile[] = [];
    const rejected: string[] = [];

    for (const relative of listEntries(root)) {
      const draftPath = path.join(root, relative);
      if (this.isAllowed(relative, draftPath)) {
        allowed.push({ file: relative, draftPath, livePath: path.join(this.deps.paths.factoryDir, relative) });
      } else {
        rejected.push(relative);
      }
    }

    if (rejected.length > 0) {
      throw new FactoryError(`${ONBOARDING_FILES.drafts}/ holds files fac does not write: ${rejected.join(', ')}`);
    }

    return allowed;
  }

  private isAllowed(relative: string, draftPath: string): boolean {
    if (!fs.lstatSync(draftPath).isFile()) {
      return false;
    }
    const [folder, name, ...deeper] = relative.split('/');
    if (name === undefined || deeper.length > 0) {
      return false;
    }
    if (folder === 'context') {
      return CONTEXT_DOC.test(name) && name.toLowerCase() !== CONTEXT_README;
    }
    if (folder === 'personas') {
      return this.isLocalNoteOfLoadedPersona(name);
    }

    return false;
  }

  private isLocalNoteOfLoadedPersona(name: string): boolean {
    const persona = LOCAL_NOTE.exec(name)?.[1];

    return persona !== undefined && persona !== ONBOARDER_PERSONA && this.deps.personaNames.has(persona);
  }
}

/** Entries under root, '/'-separated and sorted. Real directories are walked; files, symlinks and others are listed. */
function listEntries(root: string, prefix = ''): string[] {
  const entries = fs.readdirSync(path.join(root, prefix), { withFileTypes: true });

  return entries
    .flatMap(entry => {
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;

      return entry.isDirectory() ? listEntries(root, relative) : [relative];
    })
    .sort();
}
