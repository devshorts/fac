import fs from 'node:fs';
import path from 'node:path';

import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';

import type { SplitRatio } from './screen-layout.js';

/** TUI settings kept across sessions; load strips unknown keys and save keeps them, so other tools may share the file. */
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
    const parsed = UiPreferencesSchema.safeParse(this.loadRaw());
    return parsed.success ? parsed.data : {};
  }

  save(preferences: UiPreferences): void {
    const merged = this.loadRaw();
    for (const key of Object.keys(UiPreferencesSchema.shape) as (keyof UiPreferences)[]) {
      if (preferences[key] === undefined) delete merged[key];
      else merged[key] = preferences[key];
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, stringifyYaml(merged));
  }

  /** The file's top-level mapping, or {} when it is missing, malformed or not a mapping. */
  private loadRaw(): Record<string, unknown> {
    try {
      const raw: unknown = parseYaml(fs.readFileSync(this.file, 'utf8'));
      return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
}

/** Loads nothing and keeps nothing; App's default when no store is given. */
export const UNSAVED_UI_PREFERENCES: UiPreferencesStore = {
  load: () => ({}),
  save: () => undefined,
};

/** One split's saved ratio; undefined means the split's default. */
export interface SplitRatioStore {
  load(): SplitRatio;
  /** Throws when the ratio cannot be written. */
  save(ratio: SplitRatio): void;
}

/** The dashboard split's ratio, kept as dashboardSplit beside the store's other preferences. */
export function dashboardSplitStore(store: UiPreferencesStore): SplitRatioStore {
  return {
    load: () => store.load().dashboardSplit,
    save: (ratio) => store.save({ ...store.load(), dashboardSplit: ratio }),
  };
}

/** `${xdgConfigHome}/fac/ui.yml` when xdgConfigHome is non-empty, else `${home}/.config/fac/ui.yml`. */
export function uiPreferencesFile(env: { xdgConfigHome: string | undefined; home: string }): string {
  const configHome = env.xdgConfigHome === undefined || env.xdgConfigHome === '' ? path.join(env.home, '.config') : env.xdgConfigHome;
  return path.join(configHome, 'fac', 'ui.yml');
}
