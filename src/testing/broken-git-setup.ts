import fs from 'node:fs';
import path from 'node:path';
import { onTestFinished } from 'vitest';

import { shellQuoteWords } from '../process/shell-quote.js';
import { TempRepo } from './temp-repo.js';

/** Breaks the commits or pushes of a TempRepo through its git config, counts the attempts, and can repair it. */
export class BrokenGitSetup {
  private readonly attemptsFile: string;
  private readonly gitDir: string;
  private readonly hooksDir: string;

  /** Pins the hooks folder and the signing format, so the machine's global git config has no effect. */
  constructor(readonly repo: TempRepo) {
    this.gitDir = path.join(repo.root, '.git');
    this.hooksDir = path.join(this.gitDir, 'hooks');
    this.attemptsFile = path.join(this.gitDir, 'attempts.log');
    repo.git('config', 'core.hooksPath', this.hooksDir);
    repo.git('config', 'gpg.format', 'openpgp');
  }

  /** Over a fresh repo with one commit, removed when the test ends. */
  static create(): BrokenGitSetup {
    const repo = TempRepo.createUninitialized({ 'a.txt': 'a\n' });

    onTestFinished(() => {
      repo.remove();
    });

    return new BrokenGitSetup(repo);
  }

  /** How often the rejecting hook or the failing signing program ran. */
  attempts(): number {
    if (!fs.existsSync(this.attemptsFile)) {
      return 0;
    }

    return fs.readFileSync(this.attemptsFile, 'utf8').split('\n').length - 1;
  }

  failSigning(): void {
    const program = path.join(this.gitDir, 'failing-signer');
    this.writeFailingScript(program, 'no secret key');
    this.repo.git('config', 'gpg.program', program);
    this.repo.git('config', 'commit.gpgsign', 'true');
  }

  rejectHook(name: 'pre-commit' | 'pre-push', message: string): void {
    fs.mkdirSync(this.hooksDir, { recursive: true });
    this.writeFailingScript(path.join(this.hooksDir, name), message);
  }

  removeHooks(): void {
    fs.rmSync(this.hooksDir, { recursive: true, force: true });
  }

  private writeFailingScript(file: string, message: string): void {
    const script = [
      '#!/bin/sh',
      `echo attempt >> ${shellQuoteWords([this.attemptsFile])}`,
      `echo ${shellQuoteWords([message])} >&2`,
      'exit 1',
      '',
    ].join('\n');

    fs.writeFileSync(file, script, { mode: 0o755 });
  }
}
