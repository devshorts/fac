import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PersonaInput, WorkflowInput } from '../../testing/temp-repo.js';

import { parseJsonObject, stringField } from '../../runners/json-line.js';
import { LIVE_MODELS, LiveCli, liveCliLookupFromProcess } from '../../testing/live/live-cli.js';
import { LiveDriverHarness } from '../../testing/live/live-driver-harness.js';

const claude = LiveCli.detect('claude', liveCliLookupFromProcess());

const WORKFLOW: WorkflowInput = {
  stages: [
    { name: 'write', description: 'Write a note', persona: 'writer' },
    { name: 'check', description: 'Check the note', persona: 'checker' },
  ],
};

const PERSONAS: PersonaInput[] = [
  {
    name: 'writer',
    description: 'Writes a note',
    model: LIVE_MODELS.claude,
    writes: ['note.md'],
    prompt: 'Write note.md in the task folder with exactly one line: hello. Then reply DONE.',
  },
  {
    name: 'checker',
    description: 'Checks the note',
    model: LIVE_MODELS.claude,
    reads: ['note.md'],
    verdict: true,
    prompt: 'If note.md in the task folder exists and says hello, reply VERDICT: PASS. Otherwise reply VERDICT: FAIL.',
  },
];

function initModel(logFile: string): string | undefined {
  const init = fs
    .readFileSync(logFile, 'utf8')
    .split('\n')
    .map(parseJsonObject)
    .find(record => record !== undefined && stringField(record, 'subtype') === 'init');

  return init === undefined ? undefined : stringField(init, 'model');
}

describe.skipIf(!claude.enabled)(claude.suiteTitle('TaskDriver (live)'), () => {
  let harness: LiveDriverHarness;

  beforeEach(() => {
    harness = LiveDriverHarness.create({ workflow: WORKFLOW, personas: PERSONAS, claudePath: claude.requirePath() });
  });

  afterEach(async () => {
    await harness.dispose();
  });

  it('runs a two-stage workflow to the end', async () => {
    const task = harness.newTask('Live note');

    const final = await harness.drive(task.id);

    expect(final.status).toBe('done');
    expect(harness.taskFile(task.id, 'note.md')).toContain('hello');
    const personaRuns = final.runs.filter(run => run.kind === 'persona');

    expect(personaRuns.map(run => [run.stage, run.exitCode, run.model])).toEqual([
      ['write', 0, LIVE_MODELS.claude],
      ['check', 0, LIVE_MODELS.claude],
    ]);

    expect(personaRuns[1]?.verdict).toBe('pass');

    for (const run of personaRuns) {
      expect(initModel(harness.repo.paths.runLogFile(task.id, run.runId))).toContain(LIVE_MODELS.claude);
    }
  });
});
