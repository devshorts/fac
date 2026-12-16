import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CheckTrials } from './onboarding-files.js';

import { processEnvironment } from '../env/process.environment.js';
import { CliGitService } from '../git/cli-git-service.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { FileTaskStore } from '../tasks/file-task-store.js';
import { CountingIdEnv } from '../testing/counting-id-env.js';
import { OnboardingReviewReader } from './onboarding-review.js';

const TASK = 'T-001';

const TRIALS: CheckTrials = {
  setup: null,
  checks: [{ name: 'check', command: 'pnpm check', passed: true, durationMs: 10, reason: 'exit code 0' }],
};

/** A task folder with current/ and drafts/, read by a real git diff. */
class ReviewFixture {
  readonly root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-review-')));
  readonly paths = new FactoryPaths(this.root);
  readonly reader = new OnboardingReviewReader({
    paths: this.paths,
    store: new FileTaskStore(this.paths, new CountingIdEnv()),
    git: new CliGitService(processEnvironment()),
    personaNames: new Set(['builder', 'reviewer']),
  });

  dispose(): void {
    fs.rmSync(this.root, { recursive: true, force: true });
  }

  write(relative: string, content: string): void {
    const file = path.join(this.paths.taskDir(TASK), relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

describe('OnboardingReviewReader', () => {
  let fixture: ReviewFixture;

  beforeEach(() => {
    fixture = new ReviewFixture();
  });

  afterEach(() => {
    fixture.dispose();
  });

  it('diffs only the drafts that differ from current/ and marks new files', () => {
    fixture.write('current/context/repo.md', 'old\n');
    fixture.write('current/personas/builder.local.md', 'same\n');
    fixture.write('drafts/context/repo.md', 'new\n');
    fixture.write('drafts/personas/builder.local.md', 'same\n');
    fixture.write('drafts/personas/reviewer.local.md', 'fresh\n');

    const review = fixture.reader.read(TASK, { color: false });

    expect(review.drafts.ok && review.drafts.value.total).toBe(3);
    const diffs = review.drafts.ok ? review.drafts.value.diffs : [];

    expect(diffs.map(diff => [diff.file, diff.kind])).toEqual([
      ['context/repo.md', 'changed'],
      ['personas/reviewer.local.md', 'new'],
    ]);

    expect(diffs[0]?.diff).toContain('+new');
    expect(diffs[1]?.diff).toContain('new file mode');
  });

  it('reads the proposal and the trials', () => {
    const proposal = {
      baseBranch: 'main',
      setup: null,
      check: 'pnpm check',
      deploy: { kind: 'remove-stage' },
      designStage: 'keep',
    };

    fixture.write('proposal.json', JSON.stringify(proposal));
    fixture.write('check-trials.json', JSON.stringify(TRIALS));

    const review = fixture.reader.read(TASK, { color: false });

    expect(review.proposal).toEqual({ ok: true, value: proposal });
    expect(review.trials).toEqual({ ok: true, value: TRIALS });
    expect(review.drafts).toEqual({ ok: true, value: { total: 0, diffs: [] } });
  });

  it('reports each missing, invalid or disallowed file as that section problem', () => {
    fixture.write('check-trials.json', '{');
    fixture.write('drafts/notes/todo.md', 'x');

    const review = fixture.reader.read(TASK, { color: false });

    expect(review.proposal).toEqual({ ok: false, reason: 'proposal.json is missing from the task folder' });
    expect(review.trials.ok ? '' : review.trials.reason).toMatch(/^check-trials.json is invalid: invalid JSON: /);
    expect(review.drafts).toEqual({ ok: false, reason: 'drafts/ holds files fac does not write: notes/todo.md' });
  });
});
