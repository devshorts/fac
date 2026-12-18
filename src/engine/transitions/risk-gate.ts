import {
  type Gate,
  type RiskGate,
  type RiskPolicy,
  RiskPolicySchema,
  type RiskTier,
  type Stage,
} from '../../config/schema.js';

/** What decides whether a gateByRisk stage waits for a task: its tier and the workflow's policy. */
export interface TaskRisk {
  risk: RiskTier | undefined;
  policy: RiskPolicy | undefined;
}

export const DEFAULT_RISK_POLICY: RiskPolicy = RiskPolicySchema.parse({});

function policyGate(policy: RiskPolicy, risk: RiskTier | undefined): RiskGate {
  if (policy.everyTaskAuto) {
    return 'auto';
  }

  return risk === undefined ? policy.unscored : policy[risk];
}

/** The gate a passing stage applies: stage.gate, or auto when gateByRisk and the policy lets the task's tier through. */
export function riskGateFor(input: { stage: Stage; risk: RiskTier | undefined; policy: RiskPolicy | undefined }): Gate {
  const { stage, risk, policy = DEFAULT_RISK_POLICY } = input;
  if (!stage.gateByRisk) {
    return stage.gate;
  }

  return policyGate(policy, risk) === 'auto' ? 'auto' : stage.gate;
}
