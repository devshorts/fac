import { z } from 'zod';

import type { JsonObject } from '../json/json-object.js';

import { UiFile } from './ui-file.js';

/** TUI settings kept across sessions; load strips unknown keys and save keeps them, so other tools may share the file. */
export const UiPreferencesSchema = z.object({
  /** The list's share of the columns beside the detail. */
  dashboardSplit: z.number().gt(0).lt(1).optional(),
  /** The list's share of the rows above or below the detail. */
  dashboardStackedSplit: z.number().gt(0).lt(1).optional(),
});

export type UiPreferences = z.infer<typeof UiPreferencesSchema>;

export interface UiPreferencesStore {
  /** Missing or unreadable preferences load as {}. */
  load(): UiPreferences;
  /** Throws when the preferences cannot be written. */
  save(preferences: UiPreferences): void;
}

/** Sets every preference to undefined, which UiFile.update removes. */
export const NO_UI_PREFERENCES: Readonly<Record<string, undefined>> = Object.fromEntries(
  Object.keys(UiPreferencesSchema.shape).map(key => [key, undefined])
);

/** The preferences among the values of ui.yml; {} when one of them is invalid. */
export function uiPreferencesIn(values: JsonObject): UiPreferences {
  const parsed = UiPreferencesSchema.safeParse(values);

  return parsed.success ? parsed.data : {};
}

/** A YAML file outside the repo, created with its directory on the first save. */
export class FileUiPreferences implements UiPreferencesStore {
  private readonly uiFile: UiFile;

  constructor(file: string) {
    this.uiFile = new UiFile(file);
  }

  load(): UiPreferences {
    const content = this.uiFile.read();

    return content.ok ? uiPreferencesIn(content.values) : {};
  }

  save(preferences: UiPreferences): void {
    this.uiFile.update({ ...NO_UI_PREFERENCES, ...preferences });
  }
}

/** Loads nothing and keeps nothing; App's default when no store is given. */
export const UNSAVED_UI_PREFERENCES: UiPreferencesStore = {
  load: () => ({}),
  save: () => undefined,
};
