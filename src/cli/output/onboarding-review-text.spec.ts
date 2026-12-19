import { describe, expect, it } from 'vitest';

import type { CheckTrial, CheckTrials, OnboardingProposal } from '../../onboard/onboarding-files.js';
import type { OnboardingReview } from '../../onboard/onboarding-review.js';

import { formatOnboardingReview } from './onboarding-review-text.js';

const PROPOSAL: OnboardingProposal = {
  baseBranch: 'main',
  setup: 'pnpm install --frozen-lockfile',
  check: 'pnpm check && pnpm build',
  deploy: { kind: 'remove-stage' },
  designStage: 'keep',
};

function trial(name: string, command: string, reason = 'exit code 0'): CheckTrial {
  return { name, command, passed: reason === 'exit code 0', durationMs: 10, reason };
}

function review(overrides: Partial<OnboardingReview> = {}): OnboardingReview {
  const trials: CheckTrials = { setup: null, checks: [trial('check', 'pnpm check'), trial('build', 'pnpm build')] };

  return {
    proposal: { ok: true, value: PROPOSAL },
    trials: { ok: true, value: trials },
    drafts: { ok: true, value: { total: 2, diffs: [] } },
    ...overrides,
  };
}

describe('formatOnboardingReview', () => {
  it('lists the proposal values with (none) for null and empty values', () => {
    const text = formatOnboardingReview(
      review({ proposal: { ok: true, value: { ...PROPOSAL, setup: null, check: '' } } })
    );

    expect(text.split('\n').slice(0, 5)).toEqual([
      'Proposed factory.yaml values',
      '  baseBranch  main',
      '  setup       (none)',
      '  check       (none)',
      '  deploy      remove the deploy stage',
    ]);
  });

  it('counts passed trials and lists only the failed ones', () => {
    const trials: CheckTrials = {
      setup: null,
      checks: [
        trial('check', 'pnpm check'),
        trial('lint', 'pnpm lint', 'exit code 1: boom'),
        trial('e2e', 'pnpm e2e | tee log', 'not run: contains "|"'),
      ],
    };

    const text = formatOnboardingReview(review({ trials: { ok: true, value: trials } }));

    expect(text).toContain(
      [
        'Check trials: 1 passed, 2 failed (left out of check)',
        '  lint  pnpm lint           exit code 1: boom',
        '  e2e   pnpm e2e | tee log  not run: contains "|"',
      ].join('\n')
    );
  });

  it('says every trial passed with no rows', () => {
    expect(formatOnboardingReview(review())).toContain('Check trials: 2 passed\n\nDraft changes');
  });

  it('lists the failed setup first when no check ran', () => {
    const trials: CheckTrials = {
      setup: { command: 'pnpm install', passed: false, durationMs: 10, reason: 'exit code 1: ERR' },
      checks: [trial('test', 'pnpm test', 'not run: setup failed')],
    };

    const text = formatOnboardingReview(review({ trials: { ok: true, value: trials } }));

    expect(text).toContain(
      [
        'Check trials: setup failed, so no check ran',
        '  setup  pnpm install  exit code 1: ERR',
        '  test   pnpm test     not run: setup failed',
      ].join('\n')
    );
  });

  it('prints a label line and the diff for each changed draft, separated by blank lines', () => {
    const diffs = [
      { file: 'context/repo.md', kind: 'changed' as const, diff: 'diff --git a b\n-old\n+new\n' },
      { file: 'personas/reviewer.local.md', kind: 'new' as const, diff: 'diff --git c d\n+fresh\n' },
    ];

    const text = formatOnboardingReview(review({ drafts: { ok: true, value: { total: 3, diffs } } }));

    expect(
      text.endsWith(
        [
          'Draft changes: 2 of 3 drafts differ from .factory/',
          '',
          'context/repo.md (changed)',
          'diff --git a b',
          '-old',
          '+new',
          '',
          'personas/reviewer.local.md (new)',
          'diff --git c d',
          '+fresh',
        ].join('\n')
      )
    ).toBe(true);
  });

  it('says when every draft matches', () => {
    expect(formatOnboardingReview(review())).toContain('Draft changes: none; every draft matches .factory/');
  });

  it('prints each section problem under its plain heading', () => {
    const text = formatOnboardingReview({
      proposal: { ok: false, reason: 'proposal.json is invalid: check: expected string' },
      trials: { ok: false, reason: 'check-trials.json is missing from the task folder' },
      drafts: { ok: false, reason: 'drafts/ holds files fac does not write: notes/todo.md' },
    });

    expect(text).toBe(
      [
        'Proposed factory.yaml values',
        '  proposal.json is invalid: check: expected string',
        '',
        'Check trials',
        '  check-trials.json is missing from the task folder',
        '',
        'Draft changes',
        '  drafts/ holds files fac does not write: notes/todo.md',
      ].join('\n')
    );
  });
});
