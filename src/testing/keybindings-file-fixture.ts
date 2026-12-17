import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { UserConfigPaths } from '../paths/user-config-paths.js';
import { KeybindingsFile } from '../tui/keybindings-file.js';

/** A temp XDG config home with room for a keybindings.yml and a config.yaml; owns the temp dir. */
export class KeybindingsFileFixture {
  readonly paths: UserConfigPaths;

  /** Absolute path of keybindings.yml. */
  get file(): string {
    return this.paths.keybindingsFile;
  }

  get keybindings(): KeybindingsFile {
    return new KeybindingsFile(this.file);
  }

  private constructor(readonly xdgConfigHome: string) {
    this.paths = UserConfigPaths.resolve({ xdgConfigHome, home: xdgConfigHome });
  }

  /** No keybindings.yml, nor its directory. */
  static missing(): KeybindingsFileFixture {
    return new KeybindingsFileFixture(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-keybindings-')));
  }

  static with(yaml: string): KeybindingsFileFixture {
    const fixture = KeybindingsFileFixture.missing();
    fixture.write(yaml);

    return fixture;
  }

  dispose(): void {
    fs.rmSync(this.xdgConfigHome, { recursive: true, force: true });
  }

  read(): string {
    return fs.readFileSync(this.file, 'utf8');
  }

  write(yaml: string): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, yaml);
  }

  /** Writes config.yaml beside keybindings.yml. */
  writeConfig(yaml: string): void {
    fs.mkdirSync(path.dirname(this.paths.configFile), { recursive: true });
    fs.writeFileSync(this.paths.configFile, yaml);
  }
}
