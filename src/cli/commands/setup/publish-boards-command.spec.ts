import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { BoardPublishOutcome } from '../../../engine/app/board-publisher.js';

import { FactoryError } from '../../../engine/errors.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { buildProgram } from '../../program.js';

const CANVAS = 'https://claude.ai/artifact/abc';

function harness(): DriverHarness {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'design', description: 'Design', persona: 'designer' }] },
    personas: [{ name: 'designer', description: 'Designs', prompt: 'You design.' }],
  });

  onTestFinished(() => h.dispose());

  return h;
}

async function publishBoards(h: DriverHarness, id: string): Promise<RecordingCliContext> {
  const context = new RecordingCliContext(h.app);
  await buildProgram(context).parseAsync(['publish-boards', id], { from: 'user' });

  return context;
}

async function outputFor(
  outcome: BoardPublishOutcome
): Promise<Pick<RecordingCliContext, 'err' | 'exitCodes' | 'out'>> {
  const h = harness();
  vi.spyOn(h.app, 'publishBoards').mockResolvedValue(outcome);
  const { out, err, exitCodes } = await publishBoards(h, 'T-001');

  return { out, err, exitCodes };
}

describe('fac publish-boards', () => {
  it('prints what claude said and the recorded canvas', async () => {
    const claude = { exitCode: 0, stdout: `Published.\nCANVAS: ${CANVAS}\n`, stderr: 'warming up\n' };

    expect(await outputFor({ kind: 'published', url: CANVAS, stage: 'design', claude })).toEqual({
      out: [
        `Published.\nCANVAS: ${CANVAS}`,
        `Recorded ${CANVAS} for T-001. Marked the boards of gate "design" published.`,
      ],
      err: ['warming up'],
      exitCodes: [],
    });
  });

  it('ends with why the boards were not published and exits 1', async () => {
    const claude = { exitCode: 0, stdout: 'FAILED: artifacts are off\n', stderr: '' };

    expect(await outputFor({ kind: 'failed', reason: 'artifacts are off', claude })).toEqual({
      out: ['FAILED: artifacts are off', 'Boards not published: artifacts are off'],
      err: [],
      exitCodes: [1],
    });
  });

  it('prints only the reason when claude never ran', async () => {
    expect(await outputFor({ kind: 'failed', reason: 'claude is not installed', claude: undefined })).toEqual({
      out: ['Boards not published: claude is not installed'],
      err: [],
      exitCodes: [1],
    });
  });

  it('prints nothing for a gate without boards', async () => {
    const h = harness();
    const task = h.newTask();

    const { out, err, exitCodes } = await publishBoards(h, task.id);

    expect({ out, err, exitCodes }).toEqual({ out: [], err: [], exitCodes: [] });
  });

  it('fails for an unknown task', async () => {
    await expect(publishBoards(harness(), 'T-404')).rejects.toThrow(new FactoryError('No task T-404'));
  });
});
