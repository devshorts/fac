import { describe, expect, it } from 'vitest';

import { anyString } from '../../testing/asymmetric-matchers.js';
import { RiskGateFixture } from '../../testing/risk-gate-fixture.js';

const MIGRATION = { 'migrations/001.sql': 'create table a;\n' };

describe('TaskDriver at a gateByRisk stage', () => {
  it('records the tier on the task and on the run', async () => {
    const fixture = new RiskGateFixture();
    fixture.build({ signals: 'SIZE: SMALL\nRISK: LOW' });

    const done = await fixture.drive();

    expect(done.risk).toBe('low');
    expect(done.runs.find(run => run.stage === 'build')).toMatchObject({ size: 'small', risk: 'low' });
  });

  it('merges a low-risk task without waiting', async () => {
    const fixture = new RiskGateFixture();
    fixture.build({ signals: 'RISK: LOW' });

    const done = await fixture.drive();

    expect(done.status).toBe('done');
    expect(fixture.mergeCount()).toBe(1);
    expect(fixture.prLookups()).toBe(0);
  });

  it.each([
    { name: 'a high-risk task', signals: 'RISK: HIGH' },
    { name: 'an unscored task', signals: 'SIZE: SMALL' },
  ])('holds $name at the gate until approved', async ({ signals }) => {
    const fixture = new RiskGateFixture();
    fixture.build({ signals });

    const held = await fixture.drive();

    expect(held).toMatchObject({ status: 'awaiting_gate', stage: 'ci' });
    expect(held.note).toContain('Approving merges PR #7.');
    expect(fixture.mergeCount()).toBe(0);

    fixture.approve();
    const done = await fixture.drive();

    expect(done.status).toBe('done');
    expect(fixture.mergeCount()).toBe(1);
  });

  it('keeps the tier intake gave when a later persona ends with another RISK line', async () => {
    const fixture = new RiskGateFixture();
    fixture.build({ signals: 'RISK: HIGH', reviewSignals: 'Regression risk: low\nRISK: LOW' });

    const held = await fixture.drive();

    expect(held).toMatchObject({ status: 'awaiting_gate', stage: 'ci', risk: 'high' });
    expect(held.runs.find(run => run.stage === 'review')).toMatchObject({ risk: 'low' });
  });

  it('merges a high-risk task when everyTaskAuto is set', async () => {
    const fixture = new RiskGateFixture({ riskPolicy: { everyTaskAuto: true } });
    fixture.build({ signals: 'RISK: HIGH' });

    expect((await fixture.drive()).status).toBe('done');
  });

  it('holds a low-risk task for a path rule, also with everyTaskAuto', async () => {
    const fixture = new RiskGateFixture({ riskPolicy: { everyTaskAuto: true }, needsHuman: ['migrations/**'] });
    fixture.build({ signals: 'RISK: LOW', files: MIGRATION });

    const held = await fixture.drive();

    expect(held).toMatchObject({
      status: 'awaiting_gate',
      stage: 'merge',
      pathHold: { contents: { 'migrations/001.sql': anyString() } },
    });

    expect(fixture.mergeCount()).toBe(0);
  });

  it('ignores the tier at a stage without gateByRisk', async () => {
    const fixture = new RiskGateFixture({ gateByRisk: false, riskPolicy: { everyTaskAuto: true } });
    fixture.build({ signals: 'RISK: LOW' });

    expect(await fixture.drive()).toMatchObject({ status: 'awaiting_gate', stage: 'ci' });
  });
});
