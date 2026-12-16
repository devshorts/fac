import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { processEnvironment } from '../env/process.environment.js';
import { BuiltCli } from '../testing/built-cli.js';
import { KeybindingsFileFixture } from '../testing/keybindings-file-fixture.js';

const ENTER_ALTERNATE_SCREEN = '\u001B[?1049h';

let cli: BuiltCli;
let cwd: string;
let fixture: KeybindingsFileFixture;

beforeAll(() => {
  cli = BuiltCli.build();
}, 60_000);

afterAll(() => {
  cli.remove();
});

beforeEach(() => {
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-cli-keybindings-'));
  fixture = KeybindingsFileFixture.missing();
});

afterEach(() => {
  fixture.dispose();
  fs.rmSync(cwd, { recursive: true, force: true });
});

function fac(...args: string[]): { status: number | null; stdout: string; stderr: string } {
  const [command, ...prefix] = cli.argv;

  return spawnSync(command, [...prefix, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...processEnvironment(), XDG_CONFIG_HOME: fixture.xdgConfigHome },
  });
}

describe('an invalid keybindings.yml', () => {
  it.each([{ args: [] }, { args: ['keys'] }])('stops fac $args with the problems on stderr and exit 1', ({ args }) => {
    fixture.write('dashboard: {approve: [foo]}\n');

    const result = fac(...args);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid keybindings (1 problem):');
    expect(result.stderr).toContain(`${fixture.file} dashboard.approve[0]: unknown key "foo"`);
    expect(result.stdout).not.toContain(ENTER_ALTERNATE_SCREEN);
  });
});

describe('fac keys --init', () => {
  it('writes the file once, then exits 1 and leaves it unchanged', () => {
    const first = fac('keys', '--init');
    const written = fixture.read();

    const second = fac('keys', '--init');

    expect(first.status).toBe(0);
    expect(second.status).toBe(1);

    expect(second.stderr).toBe(
      `${fixture.file} already exists; edit it, or move it aside and run fac keys --init again.\n`
    );

    expect(fixture.read()).toBe(written);
  });
});
