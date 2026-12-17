import { describe, expect, it } from 'vitest';

import { dedupeArtifacts, findArtifacts, findTaskArtifacts, findTaskLinks } from './task-artifacts.js';

describe('findArtifacts', () => {
  it('finds claude.ai artifact links only, labelled by the text before them or the source', () => {
    const artifacts = findArtifacts([
      {
        source: 'design.md',
        text: 'Design canvas (approved): https://claude.ai/artifact/K8oZ\nSee https://example.com/doc.',
      },
      { source: 'pr reply', text: 'Opened https://github.com/acme/app/pull/12.' },
      {
        source: 'review.md',
        text: 'https://claude.ai/code/artifact/abc-123 and again https://claude.ai/artifact/K8oZ',
      },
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
      ticket: undefined,
      files: [
        {
          name: 'design.md',
          lines: ['Canvas: https://claude.ai/artifact/K8oZ', 'Board: https://claude.ai/artifact/R2d2'],
        },
      ],
      chat: [],
    });

    expect(artifacts).toEqual([
      { label: 'design canvas', url: 'https://claude.ai/artifact/K8oZ' },
      { label: 'Board', url: 'https://claude.ai/artifact/R2d2' },
    ]);
  });
});

describe('findTaskLinks', () => {
  it('lists the PR first, then the canvas, then claude.ai links, each url once', () => {
    const found = findTaskLinks({
      artifactUrl: 'https://claude.ai/artifact/canvas',
      ticket: undefined,
      files: [
        {
          name: 'design.md',
          lines: ['Canvas: https://claude.ai/artifact/canvas', 'Boards: https://claude.ai/artifact/boards'],
        },
      ],
      chat: [],
      runLogLinks: ['Merged pull request https://github.com/acme/app/pull/6'],
    });

    expect(found.pullRequest).toEqual({ number: 6, url: 'https://github.com/acme/app/pull/6', state: 'merged' });

    expect(found.links).toEqual([
      { label: 'pull request', url: 'https://github.com/acme/app/pull/6' },
      { label: 'design canvas', url: 'https://claude.ai/artifact/canvas' },
      { label: 'Boards', url: 'https://claude.ai/artifact/boards' },
    ]);
  });

  it('lists the ticket after the canvas', () => {
    const { links } = findTaskLinks({
      artifactUrl: 'https://claude.ai/artifact/canvas',
      ticket: { source: 'Linear', id: 'ENG-123', url: 'https://linear.app/acme/issue/ENG-123' },
      files: [{ name: 'design.md', lines: ['Boards: https://claude.ai/artifact/boards'] }],
      chat: [],
      runLogLinks: ['Merged pull request https://github.com/acme/app/pull/6'],
    });

    expect(links).toEqual([
      { label: 'pull request', url: 'https://github.com/acme/app/pull/6' },
      { label: 'design canvas', url: 'https://claude.ai/artifact/canvas' },
      { label: 'Linear ENG-123', url: 'https://linear.app/acme/issue/ENG-123' },
      { label: 'Boards', url: 'https://claude.ai/artifact/boards' },
    ]);
  });

  it('finds nothing without a PR or artifact links', () => {
    expect(findTaskLinks({ artifactUrl: undefined, ticket: undefined, files: [], chat: [], runLogLinks: [] })).toEqual({
      pullRequest: undefined,
      links: [],
    });
  });
});
