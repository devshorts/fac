import fs from 'node:fs';
import path from 'node:path';

import type { Checked } from '../config/parsing/zod-issues.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { TaskStore } from '../tasks/task-store.js';

import { FactoryError } from '../engine/errors.js';
import { applyProposalToFactoryYaml, FactoryYamlInvalidError, FactoryYamlParseError } from './factory-yaml-edit.js';
import { type DraftFile, OnboardingDrafts } from './onboarding-drafts.js';
import {
  type CheckTrial,
  type CheckTrials,
  CheckTrialsSchema,
  failedTrialsIn,
  ONBOARDING_FILES,
  type OnboardingProposal,
  OnboardingProposalSchema,
  parseOnboardingFile,
} from './onboarding-files.js';

export type ApplyOutcome =
  /** written: paths relative to the repo root, drafts first, factory.yaml last. */
  { kind: 'applied'; written: string[] } | { kind: 'rejected'; reason: string };

export interface OnboardingApplierDeps {
  paths: FactoryPaths;
  store: TaskStore;
  personaNames: ReadonlySet<string>;
}

/**
 * Copies an onboard task's approved drafts into the main checkout's .factory/ and applies proposal.json to
 * factory.yaml. Everything is validated before the first write, and a validation failure is a rejection, not a
 * thrown FactoryError, so the task blocks with the reason.
 */
export class OnboardingApplier {
  constructor(private readonly deps: OnboardingApplierDeps) {}

  apply(taskId: string): ApplyOutcome {
    const proposal = this.readProposal(taskId);
    if (!proposal.ok) {
      return rejected(proposal.reason);
    }
    const trials = this.readTrials(taskId);
    if (!trials.ok) {
      return rejected(trials.reason);
    }
    const failed = failedTrialsIn(proposal.value.check, trials.value);
    if (failed.length > 0) {
      return rejected(`${ONBOARDING_FILES.proposal} check includes ${failed.map(describeFailedTrial).join('; ')}`);
    }
    const drafts = this.listDrafts(taskId);
    if (!drafts.ok) {
      return rejected(drafts.reason);
    }
    const factoryYaml = this.editFactoryYaml(taskId, proposal.value);
    if (!factoryYaml.ok) {
      return rejected(factoryYaml.reason);
    }

    return { kind: 'applied', written: this.write(drafts.value, factoryYaml.value) };
  }

  private editFactoryYaml(taskId: string, proposal: OnboardingProposal): Checked<string> {
    try {
      return {
        ok: true,
        value: applyProposalToFactoryYaml(fs.readFileSync(this.deps.paths.workflowFile, 'utf8'), proposal),
      };
    } catch (error) {
      if (error instanceof FactoryYamlParseError) {
        return { ok: false, reason: `${error.message}. Fix it, then run \`fac resume ${taskId}\`` };
      }
      if (error instanceof FactoryYamlInvalidError) {
        return { ok: false, reason: `${error.message}. factory.yaml is unchanged` };
      }
      throw error;
    }
  }

  private listDrafts(taskId: string): Checked<DraftFile[]> {
    const drafts = new OnboardingDrafts({ paths: this.deps.paths, taskId, personaNames: this.deps.personaNames });
    try {
      return { ok: true, value: drafts.files() };
    } catch (error) {
      if (error instanceof FactoryError) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  }

  private readProposal(taskId: string): Checked<OnboardingProposal> {
    const name = ONBOARDING_FILES.proposal;

    return parseOnboardingFile({
      name,
      raw: this.deps.store.readTaskFile(taskId, name),
      schema: OnboardingProposalSchema,
    });
  }

  private readTrials(taskId: string): Checked<CheckTrials> {
    const name = ONBOARDING_FILES.trials;

    return parseOnboardingFile({ name, raw: this.deps.store.readTaskFile(taskId, name), schema: CheckTrialsSchema });
  }

  private write(drafts: readonly DraftFile[], factoryYaml: string): string[] {
    const { paths } = this.deps;

    for (const draft of drafts) {
      fs.mkdirSync(path.dirname(draft.livePath), { recursive: true });
      fs.copyFileSync(draft.draftPath, draft.livePath);
    }
    fs.writeFileSync(paths.workflowFile, factoryYaml);

    return [...drafts.map(draft => draft.livePath), paths.workflowFile].map(file =>
      path.relative(paths.repoRoot, file)
    );
  }
}

function describeFailedTrial(trial: CheckTrial): string {
  return `failed trial "${trial.name}" (${trial.command}): ${trial.reason}`;
}

function rejected(reason: string): ApplyOutcome {
  return { kind: 'rejected', reason: `Cannot apply: ${reason}.` };
}
