import path from 'node:path';

/** All on-disk locations for one repo's factory. repoRoot is the MAIN checkout, never a worktree. */
export class FactoryPaths {
  constructor(readonly repoRoot: string) {}

  get factoryDir(): string {
    return path.join(this.repoRoot, '.factory');
  }

  get workflowFile(): string {
    return path.join(this.factoryDir, 'factory.yaml');
  }

  /** Where `fac graph --svg` writes when given no file. */
  get workflowSvgFile(): string {
    return path.join(this.factoryDir, 'workflow.svg');
  }

  /** Where `fac graph --files --svg` writes when given no file. */
  get workflowFilesSvgFile(): string {
    return path.join(this.factoryDir, 'workflow-files.svg');
  }

  get personasDir(): string {
    return path.join(this.factoryDir, 'personas');
  }

  get contextDir(): string {
    return path.join(this.factoryDir, 'context');
  }

  get tasksDir(): string {
    return path.join(this.factoryDir, 'tasks');
  }

  get worktreesDir(): string {
    return path.join(this.factoryDir, 'worktrees');
  }

  /** URL and pid of the running `fac web` server; gitignored. */
  get webRecordFile(): string {
    return path.join(this.factoryDir, 'web.json');
  }

  taskDir(taskId: string): string {
    return path.join(this.tasksDir, taskId);
  }

  stateFile(taskId: string): string {
    return path.join(this.taskDir(taskId), 'state.yaml');
  }

  inboxFile(taskId: string): string {
    return path.join(this.taskDir(taskId), 'inbox.jsonl');
  }

  lockFile(taskId: string): string {
    return path.join(this.taskDir(taskId), 'driver.lock');
  }

  driverLogFile(taskId: string): string {
    return path.join(this.taskDir(taskId), 'driver.log');
  }

  runLogFile(taskId: string, runId: string): string {
    return path.join(this.taskDir(taskId), 'runs', `${runId}.jsonl`);
  }

  /** Task folder relative to the repo root, e.g. .factory/tasks/T-001, for messages shown to the user. */
  relativeTaskDir(taskId: string): string {
    return path.posix.join('.factory', 'tasks', taskId);
  }

  /** Relative worktree path as stored in TaskState.worktree. */
  relativeWorktree(taskId: string): string {
    return path.join('.factory', 'worktrees', taskId);
  }

  absolute(relativeToRepo: string): string {
    return path.join(this.repoRoot, relativeToRepo);
  }
}
