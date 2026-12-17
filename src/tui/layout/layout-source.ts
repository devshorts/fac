import { isDeepStrictEqual } from 'node:util';

import type { UiFile, UiFileContent } from '../ui-file.js';
import type { LayoutHistoryFile } from './layout-history-file.js';
import type { UiLayout } from './layout-schema.js';

import { DEFAULT_LAYOUT } from './default-layout.js';
import { type LayoutIssue, type LayoutResult, validateLayout } from './layout-validation.js';

/** Why the saved layout is not the one shown. */
export interface LayoutProblem {
  readonly file: string;
  /** At least one. */
  readonly issues: readonly LayoutIssue[];
  readonly shown: 'default' | 'last-valid';
}

export interface LoadedLayout {
  readonly layout: UiLayout;
  readonly problem?: LayoutProblem;
}

export interface LayoutSource {
  /** The same object until the saved layout or the history changes, then a new object with a new `layout`. Never throws. */
  current(): LoadedLayout;
}

/** The files a layout is loaded from. */
export interface LayoutFiles {
  readonly history: LayoutHistoryFile;
  readonly ui: UiFile;
  /** Absolute path of `ui`. */
  readonly uiPath: string;
}

/** What a layout was loaded from, to tell whether it changed. */
interface Origin {
  readonly saved: unknown;
  readonly history: string;
}

/** Always the same layout. */
export function fixedLayoutSource(layout: UiLayout): LayoutSource {
  const loaded = { layout };

  return { current: () => loaded };
}

/** The layout of a TUI that saves none. */
export const DEFAULT_LAYOUT_SOURCE = fixedLayoutSource(DEFAULT_LAYOUT);

/** The layout saved in ui.yml; while that one is invalid, the last valid one. */
export class SavedLayoutSource implements LayoutSource {
  private lastValid: UiLayout | undefined;
  private loaded: { readonly from: Origin; readonly result: LoadedLayout } | undefined;

  constructor(private readonly files: LayoutFiles) {}

  current(): LoadedLayout {
    const content = this.files.ui.read();
    // Without the ratios, so that a divider drag does not count as a new layout.
    const saved = content.ok ? { layout: content.values.layout } : content;
    const from = { saved, history: this.files.history.text() };
    if (this.loaded === undefined || !isDeepStrictEqual(from, this.loaded.from)) {
      this.loaded = { from, result: this.load(content) };
    }

    return this.loaded.result;
  }

  /** The layout to show while the saved one is invalid. */
  private fallback(issues: readonly LayoutIssue[]): LoadedLayout {
    const layout = this.lastValid ?? this.files.history.snapshots()[0]?.layout ?? DEFAULT_LAYOUT;
    const shown = isDeepStrictEqual(layout, DEFAULT_LAYOUT) ? 'default' : 'last-valid';

    return { layout: { ...layout }, problem: { file: this.files.uiPath, issues, shown } };
  }

  private load(content: UiFileContent): LoadedLayout {
    const result = savedLayoutIn(content);
    if (!result.ok) {
      return this.fallback(result.issues);
    }
    // A copy, because a reset of only the ratios must reach a TUI that compares layouts by identity.
    const layout = { ...result.layout };
    this.lastValid = layout;

    return { layout };
  }
}

/** The layout in ui.yml, validated; the default when the file has none. */
export function savedLayoutIn(content: UiFileContent): LayoutResult {
  if (!content.ok) {
    return { ok: false, issues: [{ path: '', message: content.problem }] };
  }
  const { layout } = content.values;

  return layout === undefined ? { ok: true, layout: DEFAULT_LAYOUT } : validateLayout(layout);
}
