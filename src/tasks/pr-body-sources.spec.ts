import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FactoryPaths } from '../paths/factory-paths.js';
import { CountingIdEnv } from '../testing/counting-id-env.js';
import { FileTaskStore } from './file-task-store.js';
import { briefLead, claudeArtifactUrls, readPrBodySources } from './pr-body-sources.js';

const URL_ONE = 'https://claude.ai/artifact/one';
const URL_TWO = 'https://claude.ai/public/artifacts/two';

let repoRoot: string;
let store: FileTaskStore;
let taskId: string;

beforeEach(() => {
  repoRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-pr-body-')));
  store = new FileTaskStore(new FactoryPaths(repoRoot), new CountingIdEnv());
  taskId = store.allocateId();
});

afterEach(() => {
  fs.rmSync(repoRoot, { recursive: true, force: true });
});

function sources(): ReturnType<typeof readPrBodySources> {
  return readPrBodySources(store, { taskId, taskFolder: '.factory/tasks/T-001' });
}

function write(name: string, content: string): void {
  store.writeTaskFile(taskId, name, content);
}

function writeArtifact(url: string): void {
  write('artifact.json', JSON.stringify({ url, recordedAt: '2026-12-14T00:00:00.000Z' }, null, 2));
}

describe('readPrBodySources', () => {
  it('reads pr-description.md as the prose', () => {
    write('brief.md', '## Problem\nBrief lead.\n');
    write('pr-description.md', 'We cap the body.\n');

    expect(sources().prose).toBe('We cap the body.\n');
  });

  it("falls back to the brief's first paragraph", () => {
    write('brief.md', '# T\n\n## Problem\nLead.\n\n## Scope\nX');

    expect(sources()).toEqual({ prose: 'Lead.', artifactUrls: [] });
  });

  it('reads artifact.json url', () => {
    write('brief.md', 'Lead.');
    writeArtifact(URL_ONE);

    expect(sources().artifactUrls).toEqual([URL_ONE]);
  });

  it('returns no urls without artifact.json', () => {
    write('brief.md', 'Lead.');
    write('plan.md', 'No links, only https://example.com/artifact/x.');

    expect(sources().artifactUrls).toEqual([]);
  });

  it('lists a design.md artifact link once', () => {
    write('brief.md', 'Lead.');
    writeArtifact(URL_ONE);
    write('design.md', `See ${URL_ONE} and [the board](${URL_TWO}).\n`);

    expect(sources().artifactUrls).toEqual([URL_ONE, URL_TWO]);
  });

  it('reads JSON-quoted urls once', () => {
    write('brief.md', 'Lead.');
    writeArtifact(URL_ONE);
    write('gate.json', JSON.stringify({ stage: 'design', artifact: { published: URL_ONE } }, null, 2));

    expect(sources().artifactUrls).toEqual([URL_ONE]);
  });

  it('ignores artifact urls inside markdown code', () => {
    write('brief.md', 'Lead.');
    write('plan.md', `Match \`[x](${URL_ONE})\` here.\n\n\`\`\`\n${URL_ONE}\n\`\`\`\n\nThe board: ${URL_TWO}.\n`);

    expect(sources().artifactUrls).toEqual([URL_TWO]);
  });

  it('ignores files in subfolders and files that are not markdown or JSON', () => {
    write('brief.md', 'Lead.');
    write('notes.txt', URL_ONE);
    write('design/board.md', URL_TWO);

    expect(sources().artifactUrls).toEqual([]);
  });

  it('throws when the folder has neither pr-description.md nor brief.md', () => {
    expect(() => sources()).toThrow(
      'T-001 has neither pr-description.md nor brief.md in .factory/tasks/T-001.',
    );
  });
});

describe('briefLead', () => {
  it('takes the first paragraph under ## Problem', () => {
    expect(briefLead('# Title\n\nIntro.\n\n## Problem\nThe lead\nspans lines.\n\nSecond.\n')).toBe(
      'The lead\nspans lines.',
    );
  });

  it('matches the Problem heading case-insensitively', () => {
    expect(briefLead('Intro.\n\n## problem\n\nLead.\n')).toBe('Lead.');
  });

  it('falls back to the first paragraph when Problem has none before the next section', () => {
    expect(briefLead('# T\n\nIntro.\n\n## Problem\n\n## Scope\nX\n')).toBe('Intro.');
  });

  it('takes the first paragraph of an unstructured file', () => {
    expect(briefLead('Let users log in.\n\nMore.')).toBe('Let users log in.');
  });

  it('returns an empty string when there is no paragraph', () => {
    expect(briefLead('# Only a heading\n')).toBe('');
  });
});

describe('claudeArtifactUrls', () => {
  it('keeps markdown links and angle brackets out of the url', () => {
    expect(claudeArtifactUrls('[x](https://claude.ai/artifact/a) and <https://claude.ai/artifact/b>.')).toEqual([
      'https://claude.ai/artifact/a',
      'https://claude.ai/artifact/b',
    ]);
  });

  it('strips trailing punctuation and keeps first-seen order without repeats', () => {
    expect(
      claudeArtifactUrls('https://claude.ai/artifact/b, then https://claude.ai/artifact/a; https://claude.ai/artifact/b.'),
    ).toEqual(['https://claude.ai/artifact/b', 'https://claude.ai/artifact/a']);
  });

  it('skips claude.ai urls that are not artifacts', () => {
    expect(claudeArtifactUrls('https://claude.ai/chat/123 https://claude.ai/artifact/a')).toEqual([
      'https://claude.ai/artifact/a',
    ]);
  });
});
