import { describe, expect, it } from 'vitest';

import { GateFixture } from '../testing/gate-fixture.js';
import { answerCommandLine, approveCommandLine, openCommandLine, resumeCommandLine } from './task-commands.js';

describe('task commands', () => {
  it('names the task in approve, resume and open', () => {
    expect(approveCommandLine('T-001')).toBe('fac approve T-001');
    expect(resumeCommandLine('T-001')).toBe('fac resume T-001');
    expect(openCommandLine('T-001')).toBe('fac open T-001');
  });

  it('answers a question with its first option, without the recommended suffix', () => {
    const [store, formats] = GateFixture.validGate().questions;
    if (store === undefined || formats === undefined) {
      throw new Error('fixture has two questions');
    }

    expect(answerCommandLine('T-001', store)).toBe('fac answer T-001 --json \'{"answers":{"store":"Redis"}}\'');
    expect(answerCommandLine('T-001', formats)).toBe('fac answer T-001 --json \'{"answers":{"formats":["CSV"]}}\'');
  });

  it('quotes an apostrophe in the option label for the shell', () => {
    const [store] = GateFixture.validGate().questions;
    if (store === undefined) {
      throw new Error('fixture has a question');
    }
    const question = { ...store, options: [{ label: "Bob's store", description: 'Ours.' }] };

    expect(answerCommandLine('T-001', question)).toBe(
      'fac answer T-001 --json \'{"answers":{"store":"Bob\'\\\'\'s store"}}\''
    );
  });
});
