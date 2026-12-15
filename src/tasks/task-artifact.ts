import { z } from 'zod';

import { FactoryError } from '../engine/errors.js';

/** An https:// URL, e.g. a published design canvas. */
export const HttpsUrlSchema = z.url({ protocol: /^https$/ });

/** Task-folder file holding the task's latest published design canvas. */
export const TASK_ARTIFACT_FILE = 'artifact.json';

export const TaskArtifactSchema = z.strictObject({
  url: HttpsUrlSchema,
  /** ISO timestamp of the `fac artifact` call. */
  recordedAt: z.string(),
});
export type TaskArtifact = z.infer<typeof TaskArtifactSchema>;

/** Pure. undefined when raw is undefined or does not parse, so a corrupt file reads as no link. */
export function readTaskArtifact(raw: string | undefined): TaskArtifact | undefined {
  if (raw === undefined) {
    return undefined;
  }
  try {
    const parsed = TaskArtifactSchema.safeParse(JSON.parse(raw));

    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Returns raw when it is an https:// URL; throws a one-line FactoryError otherwise. */
export function parseArtifactUrl(raw: string): string {
  if (!HttpsUrlSchema.safeParse(raw).success) {
    throw new FactoryError(`"${raw}" is not an https:// URL, e.g. https://claude.ai/artifact/abc`);
  }

  return raw;
}
