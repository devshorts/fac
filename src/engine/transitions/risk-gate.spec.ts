import { describe, expect, it } from 'vitest';

import { type RiskPolicy, RiskPolicySchema, type RiskTier, type Stage, StageSchema } from '../../config/schema.js';
import { riskGateFor } from './risk-gate.js';

function stage(fields: { gate: 'auto' | 'human' | 'if-needed'; gateByRisk?: boolean }): Stage {
  return StageSchema.parse({ name: 'ci', description: 'Watch CI', run: 'true', ...fields });
}

const RISK_GATED = stage({ gate: 'human', gateByRisk: true });

describe('riskGateFor', () => {
  it.each(['auto', 'human', 'if-needed'] as const)('returns the configured gate %s without gateByRisk', gate => {
    expect(riskGateFor({ stage: stage({ gate }), risk: 'low', policy: undefined })).toBe(gate);
  });

  it.each<{ risk: RiskTier | undefined; expected: 'auto' | 'human' }>([
    { risk: 'low', expected: 'auto' },
    { risk: 'medium', expected: 'human' },
    { risk: 'high', expected: 'human' },
    { risk: undefined, expected: 'human' },
  ])('with the default policy, gives $expected for risk $risk', ({ risk, expected }) => {
    expect(riskGateFor({ stage: RISK_GATED, risk, policy: undefined })).toBe(expected);
  });

  it.each<{ name: string; policy: Partial<RiskPolicy>; risk: RiskTier | undefined }>([
    { name: 'an override opens high', policy: { high: 'auto' }, risk: 'high' },
    { name: 'an override opens unscored', policy: { unscored: 'auto' }, risk: undefined },
    { name: 'everyTaskAuto opens high', policy: { everyTaskAuto: true }, risk: 'high' },
    { name: 'everyTaskAuto opens unscored', policy: { everyTaskAuto: true }, risk: undefined },
  ])('$name', ({ policy, risk }) => {
    expect(riskGateFor({ stage: RISK_GATED, risk, policy: RiskPolicySchema.parse(policy) })).toBe('auto');
  });

  it('keeps a tier the policy closes waiting', () => {
    const policy = RiskPolicySchema.parse({ low: 'human' });

    expect(riskGateFor({ stage: RISK_GATED, risk: 'low', policy })).toBe('human');
  });
});
