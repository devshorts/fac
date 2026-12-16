import { spawn } from 'node:child_process';

import { FactoryError } from '../engine/errors.js';

export interface GitCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface TeedGitOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
}

/**
 * Runs git, copies its output live and returns it. Git stays in fac's own process group, so stopping fac's group stops
 * it too. The copied stderr ends with a newline, so a line printed next starts its own. exitCode is 1 when a signal
 * killed git. Rejects with FactoryError when git cannot start.
 */
export function runTeedGit(args: readonly string[], options: TeedGitOptions): Promise<GitCommandResult> {
  const { cwd, env } = options;

  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, env, stdio: ['inherit', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      options.stdout.write(chunk);
    });

    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
      options.stderr.write(chunk);
    });

    child.once('error', error => {
      reject(new FactoryError(`Could not start git: ${error.message}`));
    });

    child.once('close', code => {
      if (stderr !== '' && !stderr.endsWith('\n')) {
        options.stderr.write('\n');
      }
      resolve({ exitCode: code ?? 1, stdout, stderr });
    });
  });
}
