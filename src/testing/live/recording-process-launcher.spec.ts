import os from 'node:os';
import { describe, expect, it } from 'vitest';

import { processEnvironment } from '../../env/process.environment.js';
import { NodeProcessLauncher } from '../../process/node-process-launcher.js';
import { RecordingProcessLauncher } from './recording-process-launcher.js';

const cwd = os.tmpdir();

describe('RecordingProcessLauncher', () => {
  it('records each spawn and reads flag values from its argv', async () => {
    const launcher = new RecordingProcessLauncher(
      new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 300 })
    );

    const child = launcher.spawn('sh', ['-c', 'exit 0', '--model', 'haiku'], { cwd });
    await child.exited;

    expect(launcher.spawns).toEqual([
      { command: 'sh', args: ['-c', 'exit 0', '--model', 'haiku'], cwd, pid: child.pid },
    ]);

    expect(launcher.flagValue(0, '--model')).toBe('haiku');
    expect(launcher.flagValue(0, '--resume')).toBeUndefined();
    expect(() => launcher.flagValue(1, '--model')).toThrow('no spawn at index 1');
  });

  it('kills live groups through the inner launcher', async () => {
    const launcher = new RecordingProcessLauncher(
      new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 300 })
    );

    const child = launcher.spawn('sleep', ['30'], { cwd });

    await launcher.killAll();

    expect(await child.exited).toBe(128 + os.constants.signals.SIGTERM);
  });
});
