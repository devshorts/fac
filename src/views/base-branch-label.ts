import type { BaseBranchFailure } from '../engine/engine-contracts.js';

const SHORT_COMMIT_LENGTH = 7;

export interface BaseBranchFailureLabel {
  /** "main fails its checks." */
  lead: string;
  /** "Merged last (may not be the cause): T-073 <title>. Failed run: ci on 1a2b3c4." */
  detail: string;
  runUrl: string;
}

function shortCommit(commit: string): string {
  return commit.slice(0, SHORT_COMMIT_LENGTH);
}

function lastMergedText(lastMerged: BaseBranchFailure['lastMerged']): string {
  return lastMerged.kind === 'task'
    ? `Merged last (may not be the cause): ${lastMerged.taskId} ${lastMerged.title}.`
    : `Newest commit ${shortCommit(lastMerged.commit)}: no task found.`;
}

/** Most important first, so a narrow row cuts the least important part. */
export function baseBranchFailureLabel({ branch, run, lastMerged }: BaseBranchFailure): BaseBranchFailureLabel {
  return {
    lead: `${branch} fails its checks.`,
    detail: `${lastMergedText(lastMerged)} Failed run: ${run.workflow} on ${shortCommit(run.commit)}.`,
    runUrl: run.url,
  };
}
