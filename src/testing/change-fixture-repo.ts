import fs from 'node:fs';
import path from 'node:path';

import { TempRepo } from './temp-repo.js';

const LINES = Array.from({ length: 20 }, (_, index) => `line ${index + 1}`);

function numbered(prefix: string): string {
  return LINES.map(line => `${prefix} ${line}\n`).join('');
}

/**
 * A real repo whose task branch, in its own worktree, adds new.txt, edits line 2 of a.txt, deletes b.txt and renames
 * c.txt to d.txt in one commit. origin/main is a ref at main, with no remote behind it.
 */
export class ChangeFixtureRepo {
  readonly baseRef: string;
  readonly branch = 'factory/T-001';
  readonly worktree: string;
  get root(): string {
    return this.repo.root;
  }

  private readonly repo: TempRepo;

  constructor() {
    this.repo = TempRepo.createUninitialized({
      'a.txt': numbered('a'),
      'b.txt': 'b1\nb2\n',
      'c.txt': numbered('c'),
      '.gitignore': 'wt/\n',
    });

    this.baseRef = this.repo.git('rev-parse', 'main');
    this.repo.git('update-ref', 'refs/remotes/origin/main', 'main');
    this.worktree = path.join(this.repo.root, 'wt');
    this.repo.git('worktree', 'add', '-q', '-b', this.branch, this.worktree);
    this.commitTaskWork();
  }

  commit(message: string): void {
    this.git('add', '-A');
    this.git('commit', '-q', '-m', message);
  }

  dispose(): void {
    this.repo.remove();
  }

  /** Replaces one 1-based line of a worktree file. */
  editLine(name: string, line: number, text: string): void {
    const lines = fs.readFileSync(path.join(this.worktree, name), 'utf8').split('\n');
    this.write(name, lines.map((existing, index) => (index === line - 1 ? text : existing)).join('\n'));
  }

  /** Runs git in the task's worktree. */
  git(...args: string[]): string {
    return this.repo.git('-C', this.worktree, ...args);
  }

  /** Runs git in the main checkout. */
  mainGit(...args: string[]): string {
    return this.repo.git(...args);
  }

  /** Commits `files` on main, moves origin/main there and rebases the task branch onto it. */
  rebaseOntoNewMain(files: Readonly<Record<string, string>>): void {
    this.rebaseOntoUntrackedMain(files);
    this.repo.git('update-ref', 'refs/remotes/origin/main', 'main');
  }

  /** Commits `files` on main and rebases the task branch onto it, leaving origin/main behind. Returns the new base sha. */
  rebaseOntoUntrackedMain(files: Readonly<Record<string, string>>): string {
    Object.entries(files).forEach(([name, content]) => {
      this.repo.writeFile(name, content);
    });

    this.repo.commitAll('main moved on');
    this.git('rebase', '-q', 'main');

    return this.repo.git('rev-parse', 'main');
  }

  removeWorktree(): void {
    this.repo.git('worktree', 'remove', '--force', this.worktree);
  }

  rename(from: string, to: string): void {
    fs.renameSync(path.join(this.worktree, from), path.join(this.worktree, to));
  }

  replaceWithSymlink(name: string, target: string): void {
    const link = path.join(this.worktree, name);
    fs.rmSync(link);
    fs.symlinkSync(target, link);
  }

  write(name: string, content: string): void {
    fs.writeFileSync(path.join(this.worktree, name), content);
  }

  private commitTaskWork(): void {
    this.write('new.txt', 'n1\nn2\nn3\n');
    this.editLine('a.txt', 2, 'a edited');
    fs.rmSync(path.join(this.worktree, 'b.txt'));
    this.rename('c.txt', 'd.txt');
    this.commit('task work');
  }
}
