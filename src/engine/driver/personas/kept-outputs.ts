import { createHash } from 'node:crypto';

import type { RunDelivery, RunRecord } from '../../../tasks/task-state.js';

import { runAgentLabel } from '../../../tasks/run-agent.js';

/** Content of a task file; undefined when it does not exist. */
type ReadFile = (name: string) => string | undefined;

/** What RunRecord.delivery holds after a run that passed with this feedback. */
export function deliveryOf(
  files: readonly string[],
  { feedback, read }: { feedback: string | undefined; read: ReadFile }
): RunDelivery {
  const digests = files.flatMap(name => {
    const content = read(name);

    return content === undefined ? [] : [[name, digestOf(content)] as const];
  });

  return {
    files: [...files],
    digests: Object.fromEntries(digests),
    ...(feedback === undefined ? {} : { feedbackDigest: digestOf(feedback) }),
  };
}

/**
 * The delivery the next run repeats; undefined when it has something new to act on: another stage ran since, the
 * feedback differs, or a later run left new input unanswered (see NewInputSchema). Other later runs without a delivery
 * are skipped, but only for a delivery with digests, which show whether they edited a file.
 */
export function repeatedDelivery(
  runs: readonly RunRecord[],
  next: { stage: string; persona: string; scope?: string; feedback: string | undefined }
): RunDelivery | undefined {
  const sinceOtherStage = runs.slice(runs.findLastIndex(run => run.stage !== next.stage) + 1);
  const agent = runAgentLabel(next);
  const own = sinceOtherStage.filter(run => run.kind === 'persona' && runAgentLabel(run) === agent);
  const latest = own.findLast(run => run.delivery !== undefined || run.newInput !== undefined);
  const delivery = latest?.delivery;

  if (delivery === undefined || (delivery.digests === undefined && latest !== own.at(-1))) {
    return undefined;
  }
  const digest = next.feedback === undefined ? undefined : digestOf(next.feedback);

  return delivery.feedbackDigest === digest ? delivery : undefined;
}

/** The delivered files that still have the content they were delivered with; every file when no digest was recorded. */
export function keptOutputs({ files, digests }: RunDelivery, read: ReadFile): readonly string[] {
  if (digests === undefined) {
    return files;
  }

  return files.filter(name => {
    const content = read(name);

    return content !== undefined && digests[name] === digestOf(content);
  });
}

function digestOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
