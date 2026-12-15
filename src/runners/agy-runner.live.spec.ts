import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { systemEnv } from '../env/runtime-env.js';
import { LIVE_MODELS, LiveCli, liveCliLookupFromProcess } from '../testing/live/live-cli.js';
import { LiveRunnerFixture, liveToken } from '../testing/live/live-runner-fixture.js';

const agy = LiveCli.detect('agy', liveCliLookupFromProcess());

describe.skipIf(!agy.enabled)(agy.suiteTitle('AgyRunner (live)'), () => {
  let fixture: LiveRunnerFixture;

  beforeEach(() => {
    fixture = LiveRunnerFixture.create({ agy: agy.requirePath() });
  });

  afterEach(async () => {
    await fixture.dispose();
  });

  it('a follow-up message runs a second turn on the same conversation', async () => {
    const token = liveToken(systemEnv, 'CODE');
    fixture.requests.channel.queueMessage('What was the code word? Reply with only the code word.');

    const outcome = await fixture
      .runner('agy')
      .run(fixture.request('agy', { firstMessage: `The code word is ${token}. Reply with exactly OK.` }));

    expect(outcome.exitCode).toBe(0);
    expect(outcome.turnTexts).toHaveLength(2);
    expect(outcome.turnTexts[0], 'empty text means the runner captured no agent_response text').not.toBe('');
    expect(outcome.sessionId).not.toBe('');
    expect(fixture.launcher.flagValue(0, '--conversation')).toBeUndefined();
    expect(fixture.launcher.flagValue(1, '--conversation')).toBe(outcome.sessionId);
    expect(outcome.turnTexts[1]).toContain(token);

    expect([0, 1].map(index => fixture.launcher.flagValue(index, '--model'))).toEqual([
      LIVE_MODELS.agy,
      LIVE_MODELS.agy,
    ]);
  });
});
