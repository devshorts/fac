const MAX_SLUG_LENGTH = 40;

/** Branch-safe slug of a task title: lowercase [a-z0-9-], at most 40 characters. */
export function taskSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/, '');
}
