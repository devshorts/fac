import { isDeepStrictEqual } from 'node:util';

import type { UserConfigPaths } from '../../paths/user-config-paths.js';
import type { UiLayout } from './layout-schema.js';

import { errorMessage, FactoryError } from '../../engine/errors.js';
import { type RuntimeEnv, systemEnv } from '../../env/runtime-env.js';
import { UiFile } from '../ui-file.js';
import { NO_UI_PREFERENCES, uiPreferencesIn } from '../ui-preferences.js';
import { DEFAULT_LAYOUT } from './default-layout.js';
import { LayoutHistoryFile, type LayoutSnapshot } from './layout-history-file.js';
import {
  type LayoutFiles,
  type LayoutSource,
  type LoadedLayout,
  savedLayoutIn,
  SavedLayoutSource,
} from './layout-source.js';
import { type LayoutIssue, validateLayout } from './layout-validation.js';

export type ApplyResult =
  { readonly ok: false; readonly issues: readonly LayoutIssue[] } | { readonly ok: true; readonly changed: boolean };

/** Changes the user's layout in ui.yml and keeps the layouts before it. apply, undo and reset throw FactoryError when a file cannot be read or written. */
export class LayoutStore implements LayoutSource {
  private readonly files: LayoutFiles;
  private readonly source: SavedLayoutSource;

  constructor(
    paths: Pick<UserConfigPaths, 'layoutHistoryFile' | 'uiPreferencesFile'>,
    env: Pick<RuntimeEnv, 'uuid'> = systemEnv
  ) {
    this.files = {
      history: new LayoutHistoryFile(paths.layoutHistoryFile, env),
      ui: new UiFile(paths.uiPreferencesFile, env),
      uiPath: paths.uiPreferencesFile,
    };

    this.source = new SavedLayoutSource(this.files);
  }

  /** Writes nothing when the layout is invalid or already in effect. */
  apply(raw: unknown): ApplyResult {
    const result = validateLayout(raw);
    if (!result.ok) {
      return result;
    }

    return { ok: true, changed: this.replaceWith(snapshotOf(result.layout)) };
  }

  current(): LoadedLayout {
    return this.source.current();
  }

  reset(): { readonly changed: boolean } {
    return { changed: this.replaceWith({}) };
  }

  /** Steps back one layout. An edit by hand counts as a step, so an invalid one gives way to the last valid layout. */
  undo(): 'nothing-to-undo' | 'restored' {
    const [newest, ...older] = this.files.history.snapshots();
    if (newest === undefined) {
      return 'nothing-to-undo';
    }
    const remaining = hasLayoutOf(this.savedSnapshot(), newest) ? older : [newest, ...older];
    const [restored] = remaining;
    if (restored === undefined) {
      return 'nothing-to-undo';
    }
    this.write(restored, remaining);

    return 'restored';
  }

  /** Makes `next` the layout in effect and returns whether that changed anything. */
  private replaceWith(next: LayoutSnapshot): boolean {
    const current = this.savedSnapshot();
    if (isDeepStrictEqual(next, current)) {
      return false;
    }
    this.write(next, [next, ...stepsBefore(next, current, this.files.history.snapshots())]);

    return true;
  }

  /** The state in ui.yml; undefined when its layout is invalid. */
  private savedSnapshot(): LayoutSnapshot | undefined {
    const content = this.files.ui.read();
    const result = savedLayoutIn(content);

    return content.ok && result.ok ? { ...snapshotOf(result.layout), ...uiPreferencesIn(content.values) } : undefined;
  }

  private write({ layout, ...preferences }: LayoutSnapshot, history: readonly LayoutSnapshot[]): void {
    try {
      this.files.ui.update({ ...NO_UI_PREFERENCES, ...preferences, layout });
      this.files.history.save(history);
    } catch (error) {
      throw error instanceof FactoryError
        ? error
        : new FactoryError(`Could not save the layout: ${errorMessage(error)}`);
    }
  }
}

/** The history to keep below `next`. `current` is undefined when the saved layout is invalid, which is no step to go back to. */
function stepsBefore(
  next: LayoutSnapshot,
  current: LayoutSnapshot | undefined,
  earlier: readonly LayoutSnapshot[]
): readonly LayoutSnapshot[] {
  const [newest, ...older] = earlier;
  if (current === undefined) {
    return isDeepStrictEqual(next, newest) ? older : earlier;
  }

  // A moved divider updates the newest entry; it is not a step of its own.
  return [current, ...(hasLayoutOf(current, newest) ? older : earlier)];
}

/** The default is stored as no layout, so that a fac upgrade brings its new default. */
function snapshotOf(layout: UiLayout): LayoutSnapshot {
  return isDeepStrictEqual(layout, DEFAULT_LAYOUT) ? {} : { layout };
}

/** Whether both hold the same layout, whatever their ratios. */
function hasLayoutOf(one: LayoutSnapshot | undefined, other: LayoutSnapshot | undefined): boolean {
  return one !== undefined && other !== undefined && isDeepStrictEqual(one.layout, other.layout);
}
