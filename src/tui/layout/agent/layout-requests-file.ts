import fs from 'node:fs';
import { z } from 'zod';

import type { RuntimeEnv } from '../../../env/runtime-env.js';

import { parseJson } from '../../../config/zod-issues.js';
import { errorMessage, FactoryError } from '../../../engine/errors.js';
import { writeFileAtomically } from '../../../files/atomic-write.js';

/** A request the layout agent has answered. */
export interface PastRequest {
  readonly request: string;
  /** The agent's summary of the change, or why it made none. */
  readonly result: string;
}

export const MAX_PAST_REQUESTS = 5;

const RequestsSchema = z.object({ requests: z.array(z.object({ request: z.string(), result: z.string() })) });

/** The latest answered requests, so that a follow-up can refer to them. */
export class LayoutRequestsFile {
  constructor(
    private readonly file: string,
    private readonly env: Pick<RuntimeEnv, 'uuid'>
  ) {}

  /** Keeps the newest MAX_PAST_REQUESTS. Throws FactoryError when it cannot write. */
  add(entry: PastRequest): void {
    const requests = [...this.load(), entry].slice(-MAX_PAST_REQUESTS);

    try {
      writeFileAtomically(this.file, `${JSON.stringify({ requests }, null, 2)}\n`, this.env);
    } catch (error) {
      throw new FactoryError(`Could not record the layout request in ${this.file}: ${errorMessage(error)}`);
    }
  }

  /** Oldest first; [] when the file is missing or malformed. */
  load(): readonly PastRequest[] {
    const parsed = parseJson(RequestsSchema, this.text());

    return parsed.ok ? parsed.value.requests : [];
  }

  private text(): string {
    try {
      return fs.readFileSync(this.file, 'utf8');
    } catch {
      return '';
    }
  }
}
