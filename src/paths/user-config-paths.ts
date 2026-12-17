import path from 'node:path';

/** The environment values that locate the user's config, read once at the CLI entry. */
export interface UserConfigEnv {
  readonly xdgConfigHome: string | undefined;
  readonly home: string;
}

/** fac's per-user files, outside any repo. */
export class UserConfigPaths {
  /** The settings the user writes for every repo. */
  get configFile(): string {
    return path.join(this.dir, 'config.yaml');
  }

  /** The user's TUI key overrides. */
  get keybindingsFile(): string {
    return path.join(this.dir, 'keybindings.yml');
  }

  /** The folder of the agent that changes the TUI layout: its log and its latest requests. */
  get layoutAgentDir(): string {
    return path.join(this.dir, 'layout-agent');
  }

  /** The earlier TUI layouts, for undo. */
  get layoutHistoryFile(): string {
    return path.join(this.dir, 'layout-history.json');
  }

  /** The TUI settings fac saves across sessions. */
  get uiPreferencesFile(): string {
    return path.join(this.dir, 'ui.yml');
  }

  constructor(readonly dir: string) {}

  /** `<xdgConfigHome>/fac` when xdgConfigHome is non-empty, else `<home>/.config/fac`. */
  static resolve(env: UserConfigEnv): UserConfigPaths {
    const configHome =
      env.xdgConfigHome === undefined || env.xdgConfigHome === '' ? path.join(env.home, '.config') : env.xdgConfigHome;

    return new UserConfigPaths(path.join(configHome, 'fac'));
  }
}
