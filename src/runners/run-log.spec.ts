import { describe, expect, it } from 'vitest';

import { RunLog } from './run-log.js';
import { RunRequestFactory } from './testing/run-request-factory.js';

describe('RunLog', () => {
  it('appends a note as a fac_note record after the raw lines', () => {
    const factory = RunRequestFactory.forTest();
    const log = new RunLog(factory.logPath);

    log.append('raw line');
    log.appendNote('ended');

    expect(factory.logLines()).toEqual(['raw line', JSON.stringify({ type: 'fac_note', text: 'ended' })]);
  });
});
