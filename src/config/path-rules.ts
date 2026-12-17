import { minimatch } from 'minimatch';
import { z } from 'zod';

const MATCH_OPTIONS = { dot: true, nonegate: true, nocomment: true };

/** An entry that breaks this could never match a path that git prints, so it would protect nothing. */
function isRepoRelative(entry: string): boolean {
  return !/^[/!]/.test(entry) && !entry.split('/').some(segment => segment === '.' || segment === '..');
}

const PathPatternSchema = z
  .string()
  .min(1)
  .refine(isRepoRelative, 'must be a path, directory or glob relative to the repo root, without a leading "/" or "!"');

export const PathRulesSchema = z.strictObject({
  /** A task that changes a matching file waits for a person before a stage with enforcesPathRules. */
  'needs-human': z.array(PathPatternSchema).default([]),
});
export type PathRules = z.infer<typeof PathRulesSchema>;

/** The literal checks come first, because a real file name may hold glob characters, as in app/[id]/page.tsx. */
function matches(entry: string, file: string): boolean {
  const pattern = entry.replace(/\/+$/, '');

  return (
    file === pattern ||
    file.startsWith(`${pattern}/`) ||
    minimatch(file, pattern, MATCH_OPTIONS) ||
    minimatch(file, `${pattern}/**`, MATCH_OPTIONS)
  );
}

/** The files that match a needs-human entry, sorted, each once. Files are relative to the repo root. */
export function pathsNeedingHuman(rules: PathRules, files: readonly string[]): string[] {
  const matching = files.filter(file => rules['needs-human'].some(entry => matches(entry, file)));

  return [...new Set(matching)].toSorted();
}
