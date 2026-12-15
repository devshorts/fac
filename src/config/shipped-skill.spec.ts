import fs from 'node:fs';

import { describe, expect, it } from 'vitest';

import { packageSkillFile } from './init.js';

const PUBLISH_HEADING = '## Publish design boards';
const GATE_HEADING = '## Present a gate';

function skillText(): string {
  return fs.readFileSync(packageSkillFile(), 'utf8');
}

describe('shipped factory skill', () => {
  it.each([
    '.factory/design-canvas.json',
    'fac artifact <id> --url <url>',
    'artifact.published',
    'artifact.boards',
    'fac resume <id> --from <stage>',
  ])(
    'names %s',
    (text) => {
      expect(skillText()).toContain(text);
    },
  );

  it('publishes boards before presenting a gate', () => {
    const text = skillText();
    const publish = text.indexOf(PUBLISH_HEADING);
    const gate = text.indexOf(GATE_HEADING);

    expect(publish).toBeGreaterThanOrEqual(0);
    expect(publish).toBeLessThan(gate);
    expect(text.slice(gate)).toContain('Publish design boards');
  });
});
