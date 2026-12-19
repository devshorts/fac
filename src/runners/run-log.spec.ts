import { describe, expect, it } from 'vitest';

import { SettableClockEnv } from '../testing/settable-clock-env.js';
import { RunLog } from './run-log.js';
import { RunRequestFactory } from './testing/run-request-factory.js';

describe('RunLog', () => {
  it('appends a note as a fac_note record after the raw lines', () => {
    const factory = RunRequestFactory.forTest();
    const log = new RunLog(factory.logPath, new SettableClockEnv(new Date(0)));

    log.append('raw line');
    log.appendNote('ended');

    expect(factory.logLines()).toEqual(['raw line', JSON.stringify({ type: 'fac_note', text: 'ended' })]);
  });

  it('stamps every line with the env clock', () => {
    const factory = RunRequestFactory.forTest();
    const env = new SettableClockEnv(new Date(1000));
    const log = new RunLog(factory.logPath, env);

    log.append(JSON.stringify({ type: 'assistant' }));
    env.setNow(new Date(1500));
    log.appendNote('ended');

    expect(factory.stampedLogLines()).toEqual([
      JSON.stringify({ fac_ts: 1000, type: 'assistant' }),
      JSON.stringify({ fac_ts: 1500, type: 'fac_note', text: 'ended' }),
    ]);
  });
});
