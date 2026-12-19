import type { z } from 'zod';

import fs from 'node:fs';
import path from 'node:path';

import type { Checked } from '../config/parsing/zod-issues.js';
import type { GitService } from '../git/git-service.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { TaskStore } from '../tasks/task-store.js';

import { FactoryError } from '../engine/errors.js';
import { OnboardingDrafts } from './onboarding-drafts.js';
import {
  type CheckTrials,
  CheckTrialsSchema,
  ONBOARDING_FILES,
  type OnboardingProposal,
  OnboardingProposalSchema,
  parseOnboardingFile,
} from './onboarding-files.js';

export interface DraftDiff {
  /** Relative to .factory/, e.g. "context/repo.md". */
  file: string;
  /** new: current/ has no such file. */
  kind: 'changed' | 'new';
  /** git diff --no-index output from current/<file> to drafts/<file>. */
  diff: string;
}

export interface DraftDiffs {
  /** Every draft, including those that match current/. */
  total: number;
  /** Only the drafts that differ from current/. */
  diffs: DraftDiff[];
}

/** What an onboard task proposes, for review at its gate. Each section reads on its own; a problem hides only itself. */
export interface OnboardingReview {
  proposal: Checked<OnboardingProposal>;
  trials: Checked<CheckTrials>;
  drafts: Checked<DraftDiffs>;
}

export interface OnboardingReviewDeps {
  paths: FactoryPaths;
  store: TaskStore;
  git: GitService;
  personaNames: ReadonlySet<string>;
}

/** Reads an onboard task folder into an OnboardingReview: proposal.json, check-trials.json, and drafts/ against current/. */
export class OnboardingReviewReader {
  constructor(private readonly deps: OnboardingReviewDeps) {}

  read(taskId: string, options: { color: boolean }): OnboardingReview {
    return {
      proposal: this.readFile(taskId, { name: ONBOARDING_FILES.proposal, schema: OnboardingProposalSchema }),
      trials: this.readFile(taskId, { name: ONBOARDING_FILES.trials, schema: CheckTrialsSchema }),
      drafts: this.diffDrafts(taskId, options),
    };
  }

  private diffDrafts(taskId: string, options: { color: boolean }): Checked<DraftDiffs> {
    const { paths, personaNames, git } = this.deps;
    const taskDir = paths.taskDir(taskId);
    try {
      const drafts = new OnboardingDrafts({ paths, taskId, personaNames }).files();

      const diffs = drafts.flatMap(({ file }): DraftDiff[] => {
        const current = `${ONBOARDING_FILES.current}/${file}`;
        const exists = fs.existsSync(path.join(taskDir, current));
        const right = `${ONBOARDING_FILES.drafts}/${file}`;

        const diff = git.diffNoIndex({
          cwd: taskDir,
          ...(exists ? { left: current } : {}),
          right,
          color: options.color,
        });

        if (diff === '') {
          return [];
        }

        return [{ file, kind: exists ? 'changed' : 'new', diff }];
      });

      return { ok: true, value: { total: drafts.length, diffs } };
    } catch (error) {
      if (error instanceof FactoryError) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  }

  private readFile<T>(taskId: string, input: { name: string; schema: z.ZodType<T> }): Checked<T> {
    return parseOnboardingFile({ ...input, raw: this.deps.store.readTaskFile(taskId, input.name) });
  }
}
