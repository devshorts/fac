import type { Readable } from 'node:stream';

import type { GroupProcess } from './process-launcher.js';

export interface CollectedOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Reads both output streams of the child to the end and waits for it to exit. */
export async function collectOutput(child: GroupProcess): Promise<CollectedOutput> {
  const [stdout, stderr, exitCode] = await Promise.all([readAll(child.stdout), readAll(child.stderr), child.exited]);

  return { exitCode, stdout, stderr };
}

async function readAll(stream: Readable): Promise<string> {
  let text = '';

  for await (const chunk of stream) {
    text += String(chunk);
  }

  return text;
}
