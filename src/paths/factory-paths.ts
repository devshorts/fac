import path from 'node:path';

/** All on-disk locations for one repo's factory. repoRoot is the MAIN checkout, never a worktree. */
export class FactoryPaths {
  get contextDir(): string {
    return path.join(this.factoryDir, 'context');
  }

  get factoryDir(): string {
    return path.join(this.repoRoot, '.factory');
  }

  get personasDir(): string {
    return path.join(this.factoryDir, 'personas');
  }

  /** Held while any task's state.yaml is written. */
  get stateLockFile(): string {
    return path.join(this.tasksDir, 'state.lock');
  }

  get tasksDir(): string {
    return path.join(this.factoryDir, 'tasks');
  }

  /** URL and pid of the running `fac web` server; gitignored. */
  get webRecordFile(): string {
    return path.join(this.factoryDir, 'web.json');
  }

  get workflowFile(): string {
    return path.join(this.factoryDir, 'factory.yaml');
  }

  /** Where `fac graph --files --svg` writes when given no file. */
  get workflowFilesSvgFile(): string {
    return path.join(this.factoryDir, 'workflow-files.svg');
  }

  /** Where `fac graph --svg` writes when given no file. */
  get workflowSvgFile(): string {
    return path.join(this.factoryDir, 'workflow.svg');
  }

  get worktreesDir(): string {
    return path.join(this.factoryDir, 'worktrees');
  }

  constructor(readonly repoRoot: string) {}

  absolute(relativeToRepo: string): string {
    return path.join(this.repoRoot, relativeToRepo);
  }

  driverLogFile(taskId: string): string {
    return path.join(this.taskDir(taskId), 'driver.log');
  }

  inboxFile(taskId: string): string {
    return path.join(this.taskDir(taskId), 'inbox.jsonl');
  }

  lockFile(taskId: string): string {
    return path.join(this.taskDir(taskId), 'driver.lock');
  }

  /** Task folder relative to the repo root, e.g. .factory/tasks/T-001, for messages shown to the user. */
  relativeTaskDir(taskId: string): string {
    return path.posix.join('.factory', 'tasks', taskId);
  }

  /** Relative worktree path as stored in TaskState.worktree. */
  relativeWorktree(taskId: string): string {
    return path.join('.factory', 'worktrees', taskId);
  }

  runLogFile(taskId: string, runId: string): string {
    return path.join(this.taskDir(taskId), 'runs', `${runId}.jsonl`);
  }

  stateFile(taskId: string): string {
    return path.join(this.taskDir(taskId), 'state.yaml');
  }

  taskDir(taskId: string): string {
    return path.join(this.tasksDir, taskId);
  }
}
