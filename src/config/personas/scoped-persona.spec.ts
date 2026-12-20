import { describe, expect, it } from 'vitest';

import { PersonaSchema } from '../schema.js';
import { personaForScope, scopedFileName } from './scoped-persona.js';

describe('scopedFileName', () => {
  it('puts the folder before the extension, with + for /', () => {
    expect(scopedFileName('review.md', 'a/b')).toBe('review.a+b.md');
  });

  it('appends the folder to a name without an extension', () => {
    expect(scopedFileName('NOTES', 'a')).toBe('NOTES.a');
  });

  it('gives distinct names to folders that would read alike', () => {
    const names = ['a/b', 'a+b', 'a%2Bb'].map(folder => scopedFileName('review.md', folder));

    expect(new Set(names).size).toBe(3);
  });
});

describe('personaForScope', () => {
  const reviewer = PersonaSchema.parse({
    name: 'reviewer',
    description: 'Reviews',
    prompt: 'Review it.',
    reads: ['plan.md', 'review.md'],
    writes: ['review.md', 'pr-description.md'],
    captureTo: 'review.md',
  });

  it('scopes the files the scope run writes and drops the other writes', () => {
    const persona = personaForScope(reviewer, { folder: 'a/b', writes: ['review.md'] });

    expect(persona).toMatchObject({
      name: 'reviewer',
      reads: ['plan.md', 'review.a+b.md'],
      writes: ['review.a+b.md'],
      captureTo: 'review.a+b.md',
    });
  });

  it('drops a captureTo that the scope run leaves out', () => {
    const persona = personaForScope(
      { ...reviewer, captureTo: 'pr-description.md' },
      {
        folder: 'a',
        writes: ['review.md'],
      }
    );

    expect(persona.captureTo).toBeUndefined();
  });
});
