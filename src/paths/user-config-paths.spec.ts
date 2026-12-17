import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { UserConfigPaths } from './user-config-paths.js';

describe('UserConfigPaths', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-user-config-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('puts every file under XDG_CONFIG_HOME when it is set', () => {
    const paths = UserConfigPaths.resolve({ xdgConfigHome: root, home: '/home/me' });

    expect(paths.keybindingsFile).toBe(path.join(root, 'fac', 'keybindings.yml'));
    expect(paths.uiPreferencesFile).toBe(path.join(root, 'fac', 'ui.yml'));
    expect(paths.configFile).toBe(path.join(root, 'fac', 'config.yaml'));
    expect(paths.layoutHistoryFile).toBe(path.join(root, 'fac', 'layout-history.json'));
    expect(paths.layoutAgentDir).toBe(path.join(root, 'fac', 'layout-agent'));
  });

  it.each([undefined, ''])('falls back to ~/.config when XDG_CONFIG_HOME is %j', xdgConfigHome => {
    const paths = UserConfigPaths.resolve({ xdgConfigHome, home: root });

    expect(paths.keybindingsFile).toBe(path.join(root, '.config', 'fac', 'keybindings.yml'));
    expect(paths.uiPreferencesFile).toBe(path.join(root, '.config', 'fac', 'ui.yml'));
    expect(paths.configFile).toBe(path.join(root, '.config', 'fac', 'config.yaml'));
  });
});
