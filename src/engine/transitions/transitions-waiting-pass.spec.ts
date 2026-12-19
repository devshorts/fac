import { describe, expect, it } from 'vitest';

import { type RiskTier, type Stage, StageSchema } from '../../config/schema.js';
import { isWaitingPass, type PassGate } from './transitions.js';

const RISK_GATED: Stage = StageSchema.parse({
  name: 'ci',
  description: 'Watch CI',
  run: 'true',
  gate: 'human',
  gateByRisk: true,
});

function passGate(risk: RiskTier | undefined, answered = false): PassGate {
  return { taskRisk: { risk, policy: undefined }, answered };
}

describe('isWaitingPass at a gateByRisk stage', () => {
  it('lets a low-risk pass through and holds a high-risk pass', () => {
    const low = isWaitingPass(RISK_GATED, { kind: 'pass' }, passGate('low'));
    const high = isWaitingPass(RISK_GATED, { kind: 'pass' }, passGate('high'));

    expect(low).toBe(false);
    expect(high).toBe(true);
  });

  it('holds an unscored task', () => {
    expect(isWaitingPass(RISK_GATED, { kind: 'pass' }, passGate(undefined))).toBe(true);
  });

  it('never holds a failing result', () => {
    expect(isWaitingPass(RISK_GATED, { kind: 'fail', reason: 'red', failureContext: 'red' }, passGate('high'))).toBe(
      false
    );
  });
});
