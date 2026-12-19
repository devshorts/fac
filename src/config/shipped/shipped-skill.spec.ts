import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { packageSkillFile } from '../init.js';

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
    'fac approve <id> --source skill',
    'fac reply <id> "<answer>" --source skill',
    '"notes":"<anything else they said>"}\' --source skill',
    'fac decisions <id>',
    'fac done <id> --source skill --reason "<why>"',
    'Run `fac done` only when the user asks to end that task',
    'Run `fac force-run <id>` only when the user asks',
  ])('names %s', text => {
    expect(skillText()).toContain(text);
  });

  it('passes option previews to AskUserQuestion', () => {
    expect(skillText().replace(/\s+/g, ' ')).toContain(
      "When an option has a `preview`, pass it unchanged as that option's AskUserQuestion `preview`"
    );
  });

  it('publishes boards before presenting a gate', () => {
    const text = skillText();
    const publish = text.indexOf(PUBLISH_HEADING);
    const gate = text.indexOf(GATE_HEADING);

    expect(publish).toBeGreaterThanOrEqual(0);
    expect(publish).toBeLessThan(gate);
    expect(text.slice(gate)).toContain('Publish design boards');
  });

  it('publishes boards from a session only when fac could not', () => {
    const text = skillText().replace(/\s+/g, ' ');

    expect(text).toContain('fac publishes the boards itself before the task waits');
    expect(text).toContain('publish the boards only when that failed');

    expect(text).toContain(
      'fac did not try, because this repo may keep its boards local: ask the user before you publish'
    );
  });

  it('shows task.note at a gate', () => {
    const skill = skillText();
    const start = skill.indexOf(GATE_HEADING);
    const leadIn = skill.slice(start, skill.indexOf('**It has questions.**', start));

    expect(start).toBeGreaterThanOrEqual(0);
    expect(leadIn).toContain('task.note');
  });

  it('asks whether to create the tasks a gate proposes', () => {
    const text = skillText();
    const gate = text.slice(text.indexOf(GATE_HEADING)).replace(/\s+/g, ' ');

    expect(gate).toContain('Create these tasks, build it whole, or change it?');
    expect(gate).toContain('fac split <id> --source skill');
  });

  it('starts onboarding when asked to set up fac', () => {
    const skill = skillText();
    const start = skill.indexOf('## Set up fac in a repo');
    const section = skill.slice(start, skill.indexOf('\n## ', start + 1));

    expect(start).toBeGreaterThanOrEqual(0);

    for (const phrase of [
      'set up fac here',
      'fac init --onboard',
      'fac onboard',
      'fac questions <id>',
      'Present a gate',
    ]) {
      expect(section).toContain(phrase);
    }
  });
});
