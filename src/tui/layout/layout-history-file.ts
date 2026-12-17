import fs from 'node:fs';
import { z } from 'zod';

import type { RuntimeEnv } from '../../env/runtime-env.js';
import type { UiLayout } from './layout-schema.js';

import { parseJson } from '../../config/zod-issues.js';
import { writeFileAtomically } from '../../files/atomic-write.js';
import { type UiPreferences, UiPreferencesSchema } from '../ui-preferences.js';
import { validateLayout } from './layout-validation.js';

/** One state of the layout preferences. No layout: the built-in default. */
export interface LayoutSnapshot extends UiPreferences {
  readonly layout?: UiLayout;
}

export const MAX_SNAPSHOTS = 20;

const HistorySchema = z.object({ snapshots: z.array(z.unknown()) });
const SnapshotSchema = UiPreferencesSchema.extend({ layout: z.unknown().optional() });

/** fac's own record of the layouts in effect, apart from ui.yml so that it survives a broken edit of that file. */
export class LayoutHistoryFile {
  constructor(
    private readonly file: string,
    private readonly env: Pick<RuntimeEnv, 'uuid'>
  ) {}

  /** Keeps the newest MAX_SNAPSHOTS. */
  save(snapshots: readonly LayoutSnapshot[]): void {
    const kept = { snapshots: snapshots.slice(0, MAX_SNAPSHOTS) };

    writeFileAtomically(this.file, `${JSON.stringify(kept, null, 2)}\n`, this.env);
  }

  /** Newest first; leaves out entries that are no longer valid; [] when the file is missing or malformed. */
  snapshots(): readonly LayoutSnapshot[] {
    const history = parseJson(HistorySchema, this.text());

    return history.ok ? history.value.snapshots.flatMap(validSnapshot) : [];
  }

  /** '' when the file is missing or unreadable. */
  text(): string {
    try {
      return fs.readFileSync(this.file, 'utf8');
    } catch {
      return '';
    }
  }
}

/** The snapshot in a list of one, or [] when it is invalid. */
function validSnapshot(raw: unknown): LayoutSnapshot[] {
  const parsed = SnapshotSchema.safeParse(raw);
  if (!parsed.success) {
    return [];
  }
  const { layout, ...preferences } = parsed.data;
  if (layout === undefined) {
    return [preferences];
  }
  const result = validateLayout(layout);

  return result.ok ? [{ ...preferences, layout: result.layout }] : [];
}
