import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { ControlCommand } from '../tui/control/control-session.js';

import { processEnvironment } from '../env/process.environment.js';

/**
 * Stands in for claude in a pty. It prints `ready:<columns>x<rows>` and `cwd:<dir>`, prints `size:<columns>x<rows>`
 * on every resize, and answers each key with `got:"<key>"`, except:
 * q prints `last` and exits 3; h hides the cursor; c leaves the alternate screen and hides the cursor in one
 * sequence; b starts a background member of its process group that ignores SIGHUP and prints `bg:<pid>`.
 */
const SCRIPT = `
const { spawn } = require('node:child_process');
const BACKGROUND = "process.on('SIGHUP', () => {}); setInterval(() => {}, 1000); process.send('ready');";
const background = () => {
  const child = spawn(process.execPath, ['-e', BACKGROUND], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  child.once('message', () => { out('bg:' + child.pid + '\\r\\n'); child.disconnect(); });
};
const out = text => process.stdout.write(text);
const size = () => process.stdout.columns + 'x' + process.stdout.rows;
process.stdin.setRawMode(true);
out('ready:' + size() + '\\r\\ncwd:' + process.cwd() + '\\r\\n');
process.stdout.on('resize', () => out('size:' + size() + '\\r\\n'));
process.stdin.on('data', data => {
  const key = data.toString();
  if (key === 'q') { out('last\\r\\n'); process.exit(3); }
  else if (key === 'h') out('\\x1b[?25l');
  else if (key === 'c') out('\\x1b[?1049;25l');
  else if (key === 'b') background();
  else out('got:' + JSON.stringify(key) + '\\r\\n');
});
`;

export class FakeControlCli {
  get command(): ControlCommand {
    return { command: process.execPath, args: ['-e', SCRIPT], cwd: this.dir, env: processEnvironment() };
  }

  private constructor(readonly dir: string) {}

  static create(): FakeControlCli {
    return new FakeControlCli(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-control-'))));
  }

  remove(): void {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}
