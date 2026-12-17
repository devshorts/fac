import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

import { GitError } from './git-error.js';

/** sha256 (hex) of git's stdout, which is never held in memory. Rejects with GitError when git fails or cannot start. */
export function hashGitOutput(
  args: readonly string[],
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv }
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    const hash = createHash('sha256');
    let stderr = '';

    child.stdout.on('data', (chunk: Buffer) => {
      hash.update(chunk);
    });

    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });

    child.once('error', error => {
      reject(new GitError(args, error.message));
    });

    child.once('close', code => {
      if (code === 0) {
        resolve(hash.digest('hex'));
      } else {
        reject(new GitError(args, stderr));
      }
    });
  });
}
