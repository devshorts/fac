import fs from 'node:fs';
import path from 'node:path';

import type { FactoryPaths } from '../paths/factory-paths.js';
import type { RunRequest } from '../runners/runner.js';
import type { GateQuestions } from '../tasks/gate-questions.js';
import type { ScriptedRun } from './fake-runner.js';

import {
  type Candidates,
  type CheckTrials,
  CheckTrialsSchema,
  ONBOARDING_FILES,
  type OnboardingProposal,
} from '../onboard/onboarding-files.js';
import { DriverHarness } from './driver-harness.js';
import { TempRepo } from './temp-repo.js';

/** A Node repo with package.json scripts, a GitHub Actions workflow and a deploy script. */
export const NODE_REPO_FILES: Readonly<Record<string, string>> = {
  'package.json': `${JSON.stringify(
    {
      name: 'shop',
      private: true,
      packageManager: 'pnpm@10.14.0',
      scripts: {
        test: 'vitest run',
        typecheck: 'tsc --noEmit',
        check: 'pnpm typecheck && pnpm test',
        deploy: './scripts/deploy.sh',
      },
    },
    null,
    2
  )}\n`,
  '.github/workflows/ci.yml':
    'name: ci\non: [push]\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: pnpm check\n',
  'scripts/deploy.sh': '#!/bin/sh\nset -eu\necho deploying\n',
  'scripts/check-pass.sh': '#!/bin/sh\necho all good\n',
  'scripts/check-fail.sh': '#!/bin/sh\necho lint failed\nexit 3\n',
};

export const PASSING_CHECK = { name: 'check-pass', command: 'sh scripts/check-pass.sh' } as const;
export const FAILING_CHECK = { name: 'check-fail', command: 'sh scripts/check-fail.sh' } as const;

export const DEFAULT_DRAFTS: Readonly<Record<string, string>> = {
  'context/repo.md': '- pnpm workspace; run `pnpm check` (package.json)\n',
  'personas/builder.local.md': '- Run one test with `pnpm vitest run <file>` (package.json)\n',
  'personas/ci-shepherd.local.md': '- CI is GitHub Actions workflow `ci` (.github/workflows/ci.yml)\n',
};

export interface OnboarderRunInput {
  /** proposal.check defaults to the passing trial commands joined with &&, read from check-trials.json. */
  proposal?: Partial<OnboardingProposal>;
  /** Draft path under drafts/ -> content; DEFAULT_DRAFTS when omitted. */
  drafts?: Readonly<Record<string, string>>;
  /** gate.json; OnboardingFixture.gate(proposal) when omitted. */
  gate?: GateQuestions;
}

/** Fixtures for onboard tasks over a Node repo with the shipped .factory committed. */
export class OnboardingFixture {
  /** A passing and a failing check, no setup. */
  static candidates(overrides: Partial<Candidates> = {}): Candidates {
    return { setup: null, checks: [PASSING_CHECK, FAILING_CHECK], ...overrides };
  }

  /** gate.json whose recommended options equal the proposal. */
  static gate(proposal: OnboardingProposal): GateQuestions {
    const deploy = proposal.deploy.kind === 'command' ? proposal.deploy.run : 'Remove the deploy stage';

    return {
      stage: 'propose',
      summary: 'Confirm the setup, check and deploy commands fac will use in this repo.',
      questions: [
        OnboardingFixture.question({
          id: 'setup',
          header: 'Setup',
          subject: 'install command',
          pick: proposal.setup ?? 'No setup',
        }),
        OnboardingFixture.question({ id: 'check', header: 'Check', subject: 'check command', pick: proposal.check }),
        OnboardingFixture.question({ id: 'deploy', header: 'Deploy', subject: 'deploy command', pick: deploy }),
      ],
    };
  }

  static harness(): DriverHarness {
    return DriverHarness.fromRepo(OnboardingFixture.repo());
  }

  /** The two runs that take a started onboard task to the propose gate. */
  static onboarderRuns(input: OnboarderRunInput = {}): ScriptedRun[] {
    return [OnboardingFixture.scanRun(), OnboardingFixture.proposeRun(input)];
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

  /**
   * A propose run that reads check-trials.json and writes the drafts, proposal.json, onboarding.md (one line per
   * failed check) and gate.json.
   */
  static proposeRun(input: OnboarderRunInput = {}): ScriptedRun {
    return {
      turns: [
        {
          text: 'Drafted the onboarding files.',
          during: request => {
            OnboardingFixture.writeProposal(request, input);
          },
        },
      ],
    };
  }

  static repo(): TempRepo {
    return TempRepo.createInitialized({ ...NODE_REPO_FILES });
  }

  /** A scan run that writes scan.md and candidates.json. */
  static scanRun(candidates: Candidates = OnboardingFixture.candidates()): ScriptedRun {
    return {
      turns: [
        {
          text: 'Scanned the repo.',
          files: {
            [ONBOARDING_FILES.scanNotes]: '# Scan\n\n- pnpm workspace (package.json)\n',
            [ONBOARDING_FILES.candidates]: JSON.stringify(candidates),
          },
        },
      ],
    };
  }

  /** Every file under .factory/ except tasks/ and worktrees/, relative path -> bytes. */
  static snapshot(paths: FactoryPaths): Map<string, Buffer> {
    const files = OnboardingFixture.snapshotDir(paths.factoryDir);

    return new Map(
      [...files].filter(([relative]) => !relative.startsWith('tasks/') && !relative.startsWith('worktrees/'))
    );
  }

  /** Every regular file under dir, relative path -> bytes, sorted by path. */
  static snapshotDir(dir: string): Map<string, Buffer> {
    const files = fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => path.relative(dir, path.join(entry.parentPath, entry.name)))
      .sort();

    return new Map(files.map(relative => [relative, fs.readFileSync(path.join(dir, relative))]));
  }

  private static question(input: {
    id: string;
    header: string;
    subject: string;
    pick: string;
  }): GateQuestions['questions'][number] {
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

  private static summary(trials: CheckTrials): string {
    const failed = trials.checks
      .filter(trial => !trial.passed)
      .map(trial => `- ${trial.name} (\`${trial.command}\`): ${trial.reason}`);

    return [
      '# Onboarding',
      '',
      '- builder: one-test command (package.json)',
      '',
      '## Failed checks',
      '',
      ...failed,
      '',
    ].join('\n');
  }

  private static writeProposal(request: RunRequest, input: OnboarderRunInput): void {
    const taskDir = request.addDirs[0];
    if (taskDir === undefined) {
      throw new Error('OnboardingFixture: request has no task folder');
    }

    const trials = CheckTrialsSchema.parse(
      JSON.parse(fs.readFileSync(path.join(taskDir, ONBOARDING_FILES.trials), 'utf8'))
    );

    const check = trials.checks
      .filter(trial => trial.passed)
      .map(trial => trial.command)
      .join(' && ');

    const proposal = OnboardingFixture.proposal({ check, ...input.proposal });
    const drafts = Object.entries(input.drafts ?? DEFAULT_DRAFTS).map(([name, content]) => [`drafts/${name}`, content]);

    const files: Record<string, string> = {
      ...Object.fromEntries(drafts),
      [ONBOARDING_FILES.proposal]: JSON.stringify(proposal),
      [ONBOARDING_FILES.summary]: OnboardingFixture.summary(trials),
      'gate.json': JSON.stringify(input.gate ?? OnboardingFixture.gate(proposal)),
    };

    for (const [name, content] of Object.entries(files)) {
      const file = path.join(taskDir, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
  }
}
