import { describe, expect, it } from 'vitest';

import { PathRulesSchema, pathsNeedingHuman } from './path-rules.js';

describe('pathsNeedingHuman', () => {
  it.each([
    { name: 'a plain file', entry: 'package.json', file: 'package.json' },
    { name: 'a file in a directory', entry: 'migrations', file: 'migrations/2026/001.sql' },
    { name: 'a directory with a trailing slash', entry: 'migrations/', file: 'migrations/001.sql' },
    { name: 'a globstar', entry: '.github/**', file: '.github/workflows/ci.yml' },
    { name: 'a dotfile below a globstar', entry: 'config/**', file: 'config/.env' },
    { name: 'a globstar before a name', entry: '**/*.sql', file: 'db/changes/001.sql' },
    { name: 'a folder that a glob names', entry: 'services/*/migrations', file: 'services/billing/migrations/1.sql' },
    { name: 'a file whose name holds glob characters', entry: 'app/[id]/page.tsx', file: 'app/[id]/page.tsx' },
    { name: 'a file whose name starts with a hash', entry: '#notes', file: '#notes' },
  ])('matches $name: $entry', ({ entry, file }) => {
    expect(pathsNeedingHuman({ 'needs-human': [entry] }, [file])).toEqual([file]);
  });

  it.each([
    { name: 'a longer directory name', entry: 'migrations', file: 'migrations2/001.sql' },
    { name: 'the same name deeper in the repo', entry: 'migrations', file: 'docs/migrations/001.sql' },
    { name: 'a file below a one-level glob of files', entry: '*.json', file: 'web/package.json' },
  ])('does not match $name: $entry', ({ entry, file }) => {
    expect(pathsNeedingHuman({ 'needs-human': [entry] }, [file])).toEqual([]);
  });

  it('lists each matching file once, sorted', () => {
    const rules = { 'needs-human': ['b', '**/*.sql'] };

    expect(pathsNeedingHuman(rules, ['b/2.sql', 'a.sql', 'b/2.sql', 'c.ts'])).toEqual(['a.sql', 'b/2.sql']);
  });

  it('matches nothing without entries', () => {
    expect(pathsNeedingHuman({ 'needs-human': [] }, ['a.sql'])).toEqual([]);
  });
});

describe('PathRulesSchema', () => {
  it('defaults needs-human to no entries', () => {
    expect(PathRulesSchema.parse({})).toEqual({ 'needs-human': [] });
  });

  it.each(['', '/etc', './src', '../other', 'src/../lib', '.', '!docs/**'])('rejects the entry "%s"', entry => {
    expect(PathRulesSchema.safeParse({ 'needs-human': [entry] }).success).toBe(false);
  });
});
