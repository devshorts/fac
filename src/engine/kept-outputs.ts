import { createHash } from 'node:crypto';

import type { RunDelivery, RunRecord } from '../tasks/task-state.js';

/** What RunRecord.delivery holds after a run that passed with this feedback. */
export function deliveryOf(files: readonly string[], feedback: string | undefined): RunDelivery {
  return feedback === undefined ? { files: [...files] } : { files: [...files], feedbackDigest: digestOf(feedback) };
}

/**
 * The files a new run of the persona may leave as they are: those its last run delivered, when no other stage ran since
 * and the new run has the same feedback, so it has nothing new to act on. A chat with the persona is a run that
 * delivers nothing, so a message sent since then leaves no file to keep.
 */
export function keptOutputs(
  runs: readonly RunRecord[],
  next: { stage: string; persona: string; feedback: string | undefined }
): readonly string[] {
  const sinceOtherStage = runs.slice(runs.findLastIndex(run => run.stage !== next.stage) + 1);
  const last = sinceOtherStage.findLast(run => run.kind === 'persona' && run.persona === next.persona);

  if (last?.delivery === undefined) {
    return [];
  }
  const digest = next.feedback === undefined ? undefined : digestOf(next.feedback);

  return last.delivery.feedbackDigest === digest ? last.delivery.files : [];
}

function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
