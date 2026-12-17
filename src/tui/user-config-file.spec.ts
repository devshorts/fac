import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import { packageDefaultsDir } from '../config/init.js';
import { UserConfigPaths } from '../paths/user-config-paths.js';
import { KeybindingsFileFixture } from '../testing/keybindings-file-fixture.js';
import { UserConfigFile } from './user-config-file.js';

function configHome(): KeybindingsFileFixture {
  const fixture = KeybindingsFileFixture.missing();

  onTestFinished(() => {
    fixture.dispose();
  });

  return fixture;
}

function withYaml(yaml: string): UserConfigFile {
  const fixture = configHome();
  fixture.writeConfig(yaml);

  return new UserConfigFile(fixture.paths.configFile);
}

describe('UserConfigFile.load', () => {
  it.each([
    { name: '$XDG_CONFIG_HOME/fac/config.yaml', xdg: true, dir: 'fac' },
    { name: '~/.config/fac/config.yaml', xdg: false, dir: path.join('.config', 'fac') },
  ])('reads $name', ({ xdg, dir }) => {
    const root = configHome().xdgConfigHome;
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    fs.writeFileSync(path.join(root, dir, 'config.yaml'), 'editMode: vim\n');

    const paths = UserConfigPaths.resolve(
      xdg ? { xdgConfigHome: root, home: '/not-used' } : { xdgConfigHome: undefined, home: root }
    );

    expect(new UserConfigFile(paths.configFile).load()).toEqual({ editMode: 'vim' });
  });

  it('gives the defaults when the file is missing', () => {
    expect(new UserConfigFile(configHome().paths.configFile).load()).toEqual({ editMode: 'emacs' });
  });

  it.each(['', '# only a comment\n', '{}\n', 'editMode: emacs\n'])('gives plain typing for %j', yaml => {
    expect(withYaml(yaml).load()).toEqual({ editMode: 'emacs' });
  });

  it.each([
    { yaml: 'editMode: vi', problem: ' editMode: Invalid option: expected one of "vim"|"emacs"' },
    { yaml: 'editmode: vim', problem: ': Unrecognized key: "editmode"' },
  ])('rejects "$yaml"', ({ yaml, problem }) => {
    const config = withYaml(yaml);

    expect(() => config.load()).toThrow(`Invalid user config (1 problem):\n  ${config.file}${problem}`);
  });

  it('reports malformed YAML', () => {
    const config = withYaml('editMode: [vim\n');

    expect(() => config.load()).toThrow(`Invalid user config (1 problem):\n  ${config.file}: invalid YAML: `);
  });

  it('reports a file it cannot read instead of using the defaults', () => {
    const { configFile } = configHome().paths;
    fs.mkdirSync(configFile, { recursive: true });

    expect(() => new UserConfigFile(configFile).load()).toThrow(`  ${configFile}: could not read the file: EISDIR`);
  });
});

function readReadme(): string {
  return fs.readFileSync(path.join(path.dirname(packageDefaultsDir()), 'README.md'), 'utf8');
}

describe('README', () => {
  it('documents the file, the key and the editor order', () => {
    const readme = readReadme();
    const section = readme.slice(readme.indexOf('### User config'), readme.indexOf('## Dashboard keys'));
    const names = ['~/.config/fac/config.yaml', '$XDG_CONFIG_HOME/fac/config.yaml', 'editMode', '$VISUAL', '$EDITOR'];

    expect(names.filter(name => !section.includes(name))).toEqual([]);
    expect(readme).toMatch(/^\| V +\| .*editMode/m);
    expect(readme).toContain('### Vim keys');
  });

  it('keeps the vim keys in the last part of the dashboard keys', () => {
    const readme = readReadme();
    const section = readme.slice(readme.indexOf('### Vim keys'), readme.indexOf('## Queue'));
    const otherTopics = ['Which reorder keys', 'The list shows', 'The tabs:', 'Mouse mode'];

    expect(section).toContain('are not supported.');
    expect(section.match(/^#.*$/gm)).toEqual(['### Vim keys']);
    expect(otherTopics.filter(topic => section.includes(topic))).toEqual([]);
    expect(readme).toContain('(#vim-keys)');
  });
});
