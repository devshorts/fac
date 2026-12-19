import type { Checked } from '../../config/parsing/zod-issues.js';
import type { CheckTrials, OnboardingProposal } from '../../onboard/onboarding-files.js';
import type { DraftDiffs, OnboardingReview } from '../../onboard/onboarding-review.js';

import { formatColumns } from './text-table.js';

const NONE = '(none)';
const INDENT = '  ';

/** The review `fac questions` prints at an onboard gate: proposal values, failed trials and draft diffs. */
export function formatOnboardingReview(review: OnboardingReview): string {
  return [proposalSection(review.proposal), trialsSection(review.trials), draftsSection(review.drafts)].join('\n\n');
}

function proposalSection(read: Checked<OnboardingProposal>): string {
  const heading = 'Proposed factory.yaml values';
  if (!read.ok) {
    return withBody(heading, read.reason);
  }

  const { value } = read;
  const deploy = value.deploy.kind === 'command' ? value.deploy.run : 'remove the deploy stage';

  const rows = [
    ['baseBranch', value.baseBranch],
    ['setup', value.setup ?? NONE],
    ['check', value.check === '' ? NONE : value.check],
    ['deploy', deploy],
  ];

  return withBody(heading, formatColumns(rows));
}

function trialsSection(read: Checked<CheckTrials>): string {
  if (!read.ok) {
    return withBody('Check trials', read.reason);
  }

  const { setup, checks } = read.value;
  const failed = checks.filter(trial => !trial.passed);
  const rows = failed.map(trial => [trial.name, trial.command, trial.reason]);
  if (setup?.passed === false) {
    return withBody(
      'Check trials: setup failed, so no check ran',
      formatColumns([['setup', setup.command, setup.reason], ...rows])
    );
  }

  const passed = checks.length - failed.length;
  if (failed.length === 0) {
    return `Check trials: ${passed} passed`;
  }

  return withBody(`Check trials: ${passed} passed, ${failed.length} failed (left out of check)`, formatColumns(rows));
}

function draftsSection(read: Checked<DraftDiffs>): string {
  if (!read.ok) {
    return withBody('Draft changes', read.reason);
  }

  const { total, diffs } = read.value;
  if (diffs.length === 0) {
    return 'Draft changes: none; every draft matches .factory/';
  }
  const blocks = diffs.map(draft => `${draft.file} (${draft.kind})\n${draft.diff.trimEnd()}`);

  return [`Draft changes: ${diffs.length} of ${total} drafts differ from .factory/`, ...blocks].join('\n\n');
}

function withBody(heading: string, body: string): string {
  const indented = body.split('\n').map(line => `${INDENT}${line}`);

  return [heading, ...indented].join('\n');
}
