import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { z } from 'zod';

import type { SplitRatio } from './screen-layout.js';

/** TUI settings kept across sessions; load strips unknown keys and save keeps them, so other tools may share the file. */
export const UiPreferencesSchema = z.object({
  /** The list's share of the columns side by side. No screen reads it; it keeps its value in the file. */
  dashboardSplit: z.number().gt(0).lt(1).optional(),
  /** The list's share of the rows above the detail. */
  dashboardStackedSplit: z.number().gt(0).lt(1).optional(),
});

export type UiPreferences = z.infer<typeof UiPreferencesSchema>;

/** The preferences that hold a split's ratio, one per orientation. */
export type SplitPreference = 'dashboardSplit' | 'dashboardStackedSplit';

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
    const cleared = Object.fromEntries(Object.keys(UiPreferencesSchema.shape).map(key => [key, undefined]));
    // stringifyYaml drops undefined values, which removes the preferences that are not set.
    const merged = { ...this.loadRaw(), ...cleared, ...preferences };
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

/** One split's ratio, kept as `key` beside the store's other preferences. */
export function splitRatioStore(store: UiPreferencesStore, key: SplitPreference): SplitRatioStore {
  return {
    load: () => store.load()[key],
    save: ratio => {
      store.save({ ...store.load(), [key]: ratio });
    },
  };
}
