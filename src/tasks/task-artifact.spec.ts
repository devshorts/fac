import { describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { parseArtifactUrl, readTaskArtifact } from './task-artifact.js';

describe('readTaskArtifact', () => {
  it('reads a missing file as undefined', () => {
    expect(readTaskArtifact(undefined)).toBeUndefined();
  });

  it.each([
    ['corrupt JSON', '{'],
    ['a non-https url', JSON.stringify({ url: 'http://x.dev', recordedAt: '2026-01-01T00:00:00.000Z' })],
  ])('reads %s as undefined', (_name, raw) => {
    expect(readTaskArtifact(raw)).toBeUndefined();
  });

  it('parses a valid file', () => {
    const artifact = { url: 'https://claude.ai/artifact/x', recordedAt: '2026-01-01T00:00:00.000Z' };

    expect(readTaskArtifact(JSON.stringify(artifact))).toEqual(artifact);
  });
});

describe('parseArtifactUrl', () => {
  it('returns an https URL unchanged', () => {
    expect(parseArtifactUrl('https://claude.ai/artifact/x')).toBe('https://claude.ai/artifact/x');
  });

  it('asks for a URL when none is given', () => {
    expect(() => parseArtifactUrl(undefined)).toThrow(
      new FactoryError('--url must be an https:// URL, e.g. https://claude.ai/artifact/abc'),
    );
  });

  it.each(['ftp://x', 'not a url', 'http://claude.ai/artifact/x'])('rejects %s and quotes it', (raw) => {
    expect(() => parseArtifactUrl(raw)).toThrow(
      new FactoryError(`--url must be an https:// URL, e.g. https://claude.ai/artifact/abc, not "${raw}"`),
    );
  });
});
