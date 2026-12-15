import { describe, expect, it } from 'vitest';

import { upperSnake, varEnvName } from './command-env-names.js';

describe('upperSnake', () => {
  const cases: Array<[string, string]> = [
    ['deploy', 'DEPLOY'],
    ['deployTarget', 'DEPLOY_TARGET'],
    ['slack-channel', 'SLACK_CHANNEL'],
    ['api.v2Key', 'API_V2_KEY'],
    ['ALREADY_UPPER', 'ALREADY_UPPER'],
    ['-edge-', 'EDGE'],
  ];

  it.each(cases)('%s -> %s', (key, expected) => {
    expect(upperSnake(key)).toBe(expected);
  });
});

describe('varEnvName', () => {
  it('prefixes the upper-snake key with FAC_VAR_', () => {
    expect(varEnvName('deployTarget')).toBe('FAC_VAR_DEPLOY_TARGET');
  });
});
