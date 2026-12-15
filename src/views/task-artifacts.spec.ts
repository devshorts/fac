import { describe, expect, it } from 'vitest';

import { dedupeArtifacts, findArtifacts, findTaskArtifacts } from './task-artifacts.js';

describe('findArtifacts', () => {
  it('finds claude.ai artifact links only, labelled by the text before them or the source', () => {
    const artifacts = findArtifacts([
      { source: 'design.md', text: 'Design canvas (approved): https://claude.ai/artifact/K8oZ\nSee https://example.com/doc.' },
      { source: 'pr reply', text: 'Opened https://github.com/acme/app/pull/12.' },
      { source: 'review.md', text: 'https://claude.ai/code/artifact/abc-123 and again https://claude.ai/artifact/K8oZ' },
    ]);

    expect(artifacts).toEqual([
      { label: 'Design canvas (approved)', url: 'https://claude.ai/artifact/K8oZ' },
      { label: 'review.md', url: 'https://claude.ai/code/artifact/abc-123' },
    ]);
  });
});

describe('dedupeArtifacts', () => {
  it('keeps the first of two equal URLs in order', () => {
    const artifacts = dedupeArtifacts([
      { label: 'first', url: 'https://a.dev' },
      { label: 'other', url: 'https://b.dev' },
      { label: 'second', url: 'https://a.dev' },
    ]);

    expect(artifacts).toEqual([
      { label: 'first', url: 'https://a.dev' },
      { label: 'other', url: 'https://b.dev' },
    ]);
  });
});

describe('findTaskArtifacts', () => {
  it('puts the recorded canvas link first and drops its later mentions', () => {
    const artifacts = findTaskArtifacts({
      artifactUrl: 'https://claude.ai/artifact/K8oZ',
      files: [{ name: 'design.md', lines: ['Canvas: https://claude.ai/artifact/K8oZ', 'Board: https://claude.ai/artifact/R2d2'] }],
      chat: [],
    });

    expect(artifacts).toEqual([
      { label: 'design canvas', url: 'https://claude.ai/artifact/K8oZ' },
      { label: 'Board', url: 'https://claude.ai/artifact/R2d2' },
    ]);
  });
});
