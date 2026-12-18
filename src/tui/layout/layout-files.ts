import type { UserConfigPaths } from '../../paths/user-config-paths.js';

import { type RuntimeEnv, systemEnv } from '../../env/runtime-env.js';
import { UiFile, type UiFileContent } from '../ui-file.js';
import { DEFAULT_LAYOUT } from './default-layout.js';
import { LayoutHistoryFile } from './layout-history-file.js';
import { type LayoutResult, validateLayout } from './layout-validation.js';

/** The files that hold the saved layout and the layouts before it. */
export interface LayoutFiles {
  readonly history: LayoutHistoryFile;
  readonly ui: UiFile;
  /** Absolute path of `ui`. */
  readonly uiPath: string;
}

/** One reading of ui.yml. */
export interface SavedLayout {
  readonly content: UiFileContent;
  /** The layout in `content`, validated; the default when the file has none. */
  readonly result: LayoutResult;
}

export function openLayoutFiles(
  paths: Pick<UserConfigPaths, 'layoutHistoryFile' | 'uiPreferencesFile'>,
  env: Pick<RuntimeEnv, 'uuid'> = systemEnv
): LayoutFiles {
  return {
    history: new LayoutHistoryFile(paths.layoutHistoryFile, env),
    ui: new UiFile(paths.uiPreferencesFile, env),
    uiPath: paths.uiPreferencesFile,
  };
}

/** Never throws. */
export function readSavedLayout(ui: UiFile): SavedLayout {
  const content = ui.read();

  return { content, result: savedLayoutIn(content) };
}

/** The layout in ui.yml, validated; the default when the file has none. */
function savedLayoutIn(content: UiFileContent): LayoutResult {
  if (!content.ok) {
    return { ok: false, issues: [{ path: '', message: content.problem }] };
  }
  const { layout } = content.values;

  return layout === undefined ? { ok: true, layout: DEFAULT_LAYOUT } : validateLayout(layout);
}
