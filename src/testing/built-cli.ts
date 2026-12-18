import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { packageDefaultsDir } from '../config/init.js';

/**
 * This package compiled into a temp dir under node_modules/.cache, so its imports resolve against the package's
 * node_modules. Stage-script tests run the shipped scripts against it through FAC_CLI.
 */
export class BuiltCli {
  /** The argv prefix that runs the built CLI, as the engine passes it in FAC_CLI. */
  get argv(): readonly [command: string, ...args: string[]] {
    return [process.execPath, path.join(this.outDir, 'cli.js')];
  }

  private constructor(private readonly outDir: string) {}

  /** packageRoot holds tsconfig.build.json and node_modules; defaults to this package. */
  static build(packageRoot = path.dirname(packageDefaultsDir())): BuiltCli {
    const cacheDir = path.join(packageRoot, 'node_modules', '.cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const outDir = fs.mkdtempSync(path.join(cacheDir, 'fac-built-cli-'));

    execFileSync(
      path.join(packageRoot, 'node_modules', '.bin', 'tsc'),
      ['-p', 'tsconfig.build.json', '--outDir', outDir],
      {
        cwd: packageRoot,
        stdio: 'pipe',
      }
    );

    return new BuiltCli(outDir);
  }

  remove(): void {
    fs.rmSync(this.outDir, { recursive: true, force: true });
  }
}
