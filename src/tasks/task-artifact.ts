import { z } from 'zod';

import { FactoryError } from '../engine/errors.js';
import { HttpsUrlSchema } from './gate-questions.js';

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
  if (raw === undefined) return undefined;
  try {
    const parsed = TaskArtifactSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

const URL_HINT = '--url must be an https:// URL, e.g. https://claude.ai/artifact/abc';

/** Returns raw when it is an https:// URL; throws a one-line FactoryError otherwise. */
export function parseArtifactUrl(raw: string | undefined): string {
  if (raw === undefined) throw new FactoryError(URL_HINT);
  if (!HttpsUrlSchema.safeParse(raw).success) throw new FactoryError(`${URL_HINT}, not "${raw}"`);
  return raw;
}
