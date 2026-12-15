import fs from 'node:fs';
import path from 'node:path';

import { FactoryError } from '../engine/errors.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import { firstIssue } from '../tasks/gate-questions.js';
import type { TaskStore } from '../tasks/task-store.js';
import { FactoryYamlInvalidError, FactoryYamlParseError, applyProposalToFactoryYaml } from './factory-yaml-edit.js';
import { type DraftFile, OnboardingDrafts } from './onboarding-drafts.js';
import { ONBOARDING_FILES, type OnboardingProposal, OnboardingProposalSchema } from './onboarding-files.js';

export type ApplyOutcome =
  /** written: paths relative to the repo root, drafts first, factory.yaml last. */
  | { kind: 'applied'; written: string[] }
  | { kind: 'rejected'; reason: string };

export interface OnboardingApplierDeps {
  paths: FactoryPaths;
  store: TaskStore;
  personaNames: ReadonlySet<string>;
}

type Checked<T> = { ok: true; value: T } | { ok: false; reason: string };

/**
 * Copies an onboard task's approved drafts into the main checkout's .factory/ and applies proposal.json to
 * factory.yaml. Everything is validated before the first write, and a validation failure is a rejection, not a
 * thrown FactoryError, so the task blocks with the reason.
 */
export class OnboardingApplier {
  constructor(private readonly deps: OnboardingApplierDeps) {}

  apply(taskId: string): ApplyOutcome {
    const proposal = this.readProposal(taskId);
    if (!proposal.ok) return rejected(proposal.reason);
    const drafts = this.listDrafts(taskId);
    if (!drafts.ok) return rejected(drafts.reason);
    const factoryYaml = this.editFactoryYaml(taskId, proposal.value);
    if (!factoryYaml.ok) return rejected(factoryYaml.reason);

    return { kind: 'applied', written: this.write(drafts.value, factoryYaml.value) };
  }

  private readProposal(taskId: string): Checked<OnboardingProposal> {
    const name = ONBOARDING_FILES.proposal;
    const raw = this.deps.store.readTaskFile(taskId, name);
    if (raw === undefined) return { ok: false, reason: `${name} is missing from the task folder` };

    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch (error) {
      return { ok: false, reason: `${name} is invalid: invalid JSON: ${(error as Error).message}` };
    }
    const parsed = OnboardingProposalSchema.safeParse(json);
    if (!parsed.success) return { ok: false, reason: `${name} is invalid: ${firstIssue(parsed.error)}` };
    return { ok: true, value: parsed.data };
  }

  private listDrafts(taskId: string): Checked<DraftFile[]> {
    const drafts = new OnboardingDrafts({ paths: this.deps.paths, taskId, personaNames: this.deps.personaNames });
    try {
      return { ok: true, value: drafts.files() };
    } catch (error) {
      if (error instanceof FactoryError) return { ok: false, reason: error.message };
      throw error;
    }
  }

  private editFactoryYaml(taskId: string, proposal: OnboardingProposal): Checked<string> {
    try {
      return { ok: true, value: applyProposalToFactoryYaml(fs.readFileSync(this.deps.paths.workflowFile, 'utf8'), proposal) };
    } catch (error) {
      if (error instanceof FactoryYamlParseError) {
        return { ok: false, reason: `${error.message}. Fix it, then run \`fac resume ${taskId}\`` };
      }
      if (error instanceof FactoryYamlInvalidError) return { ok: false, reason: `${error.message}. factory.yaml is unchanged` };
      throw error;
    }
  }

  private write(drafts: readonly DraftFile[], factoryYaml: string): string[] {
    const { paths } = this.deps;
    for (const draft of drafts) {
      fs.mkdirSync(path.dirname(draft.livePath), { recursive: true });
      fs.copyFileSync(draft.draftPath, draft.livePath);
    }
    fs.writeFileSync(paths.workflowFile, factoryYaml);
    return [...drafts.map((draft) => draft.livePath), paths.workflowFile].map((file) => path.relative(paths.repoRoot, file));
  }
}

function rejected(reason: string): ApplyOutcome {
  return { kind: 'rejected', reason: `Cannot apply: ${reason}.` };
}
