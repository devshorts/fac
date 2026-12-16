import fs from 'node:fs';
import path from 'node:path';

const SKIPPED_TOP_LEVEL: ReadonlySet<string> = new Set(['tasks', 'worktrees']);

/**
 * Copies the directories and regular files under factoryDir into target, except the top-level tasks/ and worktrees/.
 * Each top-level entry is copied on its own because target usually lies inside factoryDir/tasks/.
 */
export function snapshotFactoryDir(input: { factoryDir: string; target: string }): void {
  fs.mkdirSync(input.target, { recursive: true });

  for (const entry of fs.readdirSync(input.factoryDir)) {
    if (SKIPPED_TOP_LEVEL.has(entry)) {
      continue;
    }

    fs.cpSync(path.join(input.factoryDir, entry), path.join(input.target, entry), {
      recursive: true,
      filter: isDirectoryOrFile,
    });
  }
}

function isDirectoryOrFile(source: string): boolean {
  const stat = fs.lstatSync(source);

  return stat.isDirectory() || stat.isFile();
}
