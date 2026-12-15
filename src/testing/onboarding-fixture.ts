import fs from 'node:fs';
import path from 'node:path';

import type { OnboardingProposal } from '../onboard/onboarding-files.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { GateQuestions } from '../tasks/gate-questions.js';
import { DriverHarness } from './driver-harness.js';
import type { ScriptedRun } from './fake-runner.js';
import { TempRepo } from './temp-repo.js';

/** A Node repo with package.json scripts, a GitHub Actions workflow and a deploy script. */
export const NODE_REPO_FILES: Readonly<Record<string, string>> = {
  'package.json': `${JSON.stringify(
    {
      name: 'shop',
      private: true,
      packageManager: 'pnpm@10.14.0',
      scripts: { test: 'vitest run', typecheck: 'tsc --noEmit', check: 'pnpm typecheck && pnpm test', deploy: './scripts/deploy.sh' },
    },
    null,
    2,
  )}\n`,
  '.github/workflows/ci.yml': 'name: ci\non: [push]\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm check\n',
  'scripts/deploy.sh': '#!/bin/sh\nset -eu\necho deploying\n',
};

export const DEFAULT_DRAFTS: Readonly<Record<string, string>> = {
  'context/repo.md': '- pnpm workspace; run `pnpm check` (package.json)\n',
  'personas/builder.local.md': '- Run one test with `pnpm vitest run <file>` (package.json)\n',
  'personas/ci-shepherd.local.md': '- CI is GitHub Actions workflow `ci` (.github/workflows/ci.yml)\n',
};

export interface OnboarderRunInput {
  proposal?: Partial<OnboardingProposal>;
  /** Draft path under drafts/ -> content; DEFAULT_DRAFTS when omitted. */
  drafts?: Readonly<Record<string, string>>;
}

/** Fixtures for onboard tasks over a Node repo with the shipped .factory committed. */
export class OnboardingFixture {
  static harness(): DriverHarness {
    return DriverHarness.fromRepo(OnboardingFixture.repo());
  }

  static repo(): TempRepo {
    return TempRepo.createInitialized({ ...NODE_REPO_FILES });
  }

  static proposal(overrides: Partial<OnboardingProposal> = {}): OnboardingProposal {
    return {
      baseBranch: 'main',
      setup: 'pnpm install --frozen-lockfile',
      check: 'pnpm check',
      deploy: { kind: 'command', run: './scripts/deploy.sh' },
      designStage: 'remove',
      ...overrides,
    };
  }

  /** gate.json whose recommended options equal the proposal. */
  static gate(proposal: OnboardingProposal): GateQuestions {
    const deploy = proposal.deploy.kind === 'command' ? proposal.deploy.run : 'Remove the deploy stage';
    return {
      stage: 'onboard',
      summary: 'Confirm the setup, check and deploy commands fac will use in this repo.',
      questions: [
        OnboardingFixture.question({ id: 'setup', header: 'Setup', subject: 'install command', pick: proposal.setup ?? 'No setup' }),
        OnboardingFixture.question({ id: 'check', header: 'Check', subject: 'check command', pick: proposal.check }),
        OnboardingFixture.question({ id: 'deploy', header: 'Deploy', subject: 'deploy command', pick: deploy }),
      ],
    };
  }

  /** An onboarder run that writes the drafts, proposal.json, onboarding.md and gate.json. */
  static onboarderRun(input: OnboarderRunInput = {}): ScriptedRun {
    const proposal = OnboardingFixture.proposal(input.proposal);
    const drafts = Object.entries(input.drafts ?? DEFAULT_DRAFTS).map(([name, content]) => [`drafts/${name}`, content]);
    return {
      turns: [
        {
          text: 'Drafted the onboarding files.',
          files: {
            ...Object.fromEntries(drafts),
            'proposal.json': JSON.stringify(proposal),
            'onboarding.md': '# Onboarding\n\n- builder: one-test command (package.json)\n',
            'gate.json': JSON.stringify(OnboardingFixture.gate(proposal)),
          },
        },
      ],
    };
  }

  /** Every file under .factory/ except tasks/ and worktrees/, relative path -> bytes. */
  static snapshot(paths: FactoryPaths): Map<string, Buffer> {
    const files = fs
      .readdirSync(paths.factoryDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(paths.factoryDir, path.join(entry.parentPath, entry.name)))
      .filter((relative) => !relative.startsWith('tasks/') && !relative.startsWith('worktrees/'))
      .sort();
    return new Map(files.map((relative) => [relative, fs.readFileSync(path.join(paths.factoryDir, relative))]));
  }

  private static question(input: { id: string; header: string; subject: string; pick: string }): GateQuestions['questions'][number] {
    return {
      id: input.id,
      header: input.header,
      question: `Which ${input.subject} should fac use?`,
      multiSelect: false,
      options: [
        { label: `${input.pick} (Recommended)`, description: 'Found in the repo.' },
        { label: 'None', description: 'Leave it unset.' },
      ],
    };
  }
}
