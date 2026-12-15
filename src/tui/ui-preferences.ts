import fs from 'node:fs';
import path from 'node:path';

import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';

/** TUI settings kept across sessions; unknown keys are stripped so other tools may share the file. */
export const UiPreferencesSchema = z.object({
  /** The list's share of a split dashboard. */
  dashboardSplit: z.number().gt(0).lt(1).optional(),
});

export type UiPreferences = z.infer<typeof UiPreferencesSchema>;

export interface UiPreferencesStore {
  /** Missing or unreadable preferences load as {}. */
  load(): UiPreferences;
  /** Throws when the preferences cannot be written. */
  save(preferences: UiPreferences): void;
}

/** A YAML file outside the repo, created with its directory on the first save. */
export class FileUiPreferences implements UiPreferencesStore {
  constructor(private readonly file: string) {}

  load(): UiPreferences {
    try {
      const parsed = UiPreferencesSchema.safeParse(parseYaml(fs.readFileSync(this.file, 'utf8')));
      return parsed.success ? parsed.data : {};
    } catch {
      return {};
    }
  }

  save(preferences: UiPreferences): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, stringifyYaml(preferences));
  }
}

/** Loads nothing and keeps nothing; App's default when no store is given. */
export const UNSAVED_UI_PREFERENCES: UiPreferencesStore = {
  load: () => ({}),
  save: () => undefined,
};

/** `${xdgConfigHome}/fac/ui.yml` when xdgConfigHome is non-empty, else `${home}/.config/fac/ui.yml`. */
export function uiPreferencesFile(env: { xdgConfigHome: string | undefined; home: string }): string {
  const configHome = env.xdgConfigHome === undefined || env.xdgConfigHome === '' ? path.join(env.home, '.config') : env.xdgConfigHome;
  return path.join(configHome, 'fac', 'ui.yml');
}
