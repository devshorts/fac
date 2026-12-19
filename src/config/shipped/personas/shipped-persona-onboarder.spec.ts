import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../../../testing/shipped-config.js';

const ONBOARDER_PROMPT_PHRASES = [
  'Testing setup -> builder, reviewer',
  'Checks -> builder, reviewer, `check`',
  'Review standards -> reviewer, builder, planner',
  'Architecture and contracts -> planner, plan-critic, builder',
  'UI -> designer, copy-pass, `designStage`',
  'CI -> ci-shepherd',
  'Deploy -> `deploy`',
  'Setup -> `setup`',
  'holding the facts the routing table above sends to it',
  'Deploy facts set the `deploy` value; fac never runs the deploy command during onboarding',
  'cites the source file',
  'no file trees',
  'gate.json',
  'Questions with ids `setup`, `check` and `deploy`, always',
  'The summary lists, for each persona that gets a .local.md draft, the facts routed to it',
] as const;

describe('shipped onboarder persona', () => {
  it('ships the concern routing, citation rule and gate summary', () => {
    const prompt = ShippedConfig.load().personas.get('onboarder')?.prompt.replace(/\s+/g, ' ');

    for (const phrase of ONBOARDER_PROMPT_PHRASES) {
      expect(prompt).toContain(phrase);
    }
  });
});
