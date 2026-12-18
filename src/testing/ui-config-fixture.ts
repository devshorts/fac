import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';
import { parse as parseYaml } from 'yaml';

import { UserConfigPaths } from '../paths/user-config-paths.js';
import { openLayoutFiles } from '../tui/layout/layout-files.js';
import { SavedLayoutSource } from '../tui/layout/layout-source.js';
import { LayoutStore } from '../tui/layout/layout-store.js';
import { FileUiPreferences } from '../tui/ui-preferences.js';

/** A temp config home for ui.yml and the layout history, removed when the test that made it ends. */
export class UiConfigFixture {
  readonly paths: UserConfigPaths;

  /** Absolute path of layout-history.json. */
  get historyFile(): string {
    return this.paths.layoutHistoryFile;
  }

  /** Absolute path of ui.yml. */
  get uiFile(): string {
    return this.paths.uiPreferencesFile;
  }

  private constructor(readonly root: string) {
    this.paths = UserConfigPaths.resolve({ xdgConfigHome: root, home: root });
  }

  /** Neither file, nor their directory. */
  static create(): UiConfigFixture {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-ui-config-'));

    onTestFinished(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    return new UiConfigFixture(root);
  }

  static with(uiYaml: string): UiConfigFixture {
    const fixture = UiConfigFixture.create();
    fixture.writeUi(uiYaml);

    return fixture;
  }

  /** Both files as text; a missing file is undefined. */
  contents(): { ui: string | undefined; history: string | undefined } {
    return { ui: readIfPresent(this.uiFile), history: readIfPresent(this.historyFile) };
  }

  preferences(): FileUiPreferences {
    return new FileUiPreferences(this.uiFile);
  }

  readUi(): unknown {
    return parseYaml(fs.readFileSync(this.uiFile, 'utf8'));
  }

  /** A new source, as another process would open it. */
  source(): SavedLayoutSource {
    return new SavedLayoutSource(openLayoutFiles(this.paths));
  }

  /** A new store, as another process would open it. */
  store(): LayoutStore {
    return new LayoutStore(openLayoutFiles(this.paths));
  }

  writeHistory(json: string): void {
    this.write(this.historyFile, json);
  }

  writeUi(yaml: string): void {
    this.write(this.uiFile, yaml);
  }

  private write(file: string, content: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

function readIfPresent(file: string): string | undefined {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
}
