import { describe, expect, it } from 'vitest';

import { type StackSectionInput, withStackSection } from './pr-stack-section.js';

const MIDDLE: StackSectionInput = {
  parent: { id: 'T-001', title: 'Add billing' },
  below: { taskId: 'T-002', title: 'Add the API', number: 12 },
  above: { taskId: 'T-004', title: 'Add the export', number: 14 },
};

const MIDDLE_SECTION = [
  '<!-- fac:stack -->',
  '## Stack',
  '',
  'Part of T-001: Add billing',
  '',
  '- Below: #12 (T-002: Add the API)',
  '- Above: #14 (T-004: Add the export)',
  '<!-- /fac:stack -->',
].join('\n');

describe('withStackSection', () => {
  it('appends the section after a blank line', () => {
    expect(withStackSection('We add the page.\n', MIDDLE)).toBe(`We add the page.\n\n${MIDDLE_SECTION}\n`);
  });

  it('is the section alone for an empty body', () => {
    expect(withStackSection('', MIDDLE)).toBe(`${MIDDLE_SECTION}\n`);
  });

  it('replaces only its own section and keeps the text around it', () => {
    const body = `Intro, edited by hand.\n\n${MIDDLE_SECTION}\n\n![shot](https://example.invalid/a.png)\n`;

    const updated = withStackSection(body, { ...MIDDLE, above: undefined });

    expect(updated).toBe(body.replace('- Above: #14 (T-004: Add the export)\n', ''));
  });

  it('changes nothing when applied twice', () => {
    const once = withStackSection('Body', MIDDLE);

    expect(withStackSection(once, MIDDLE)).toBe(once);
  });

  it('inserts titles with $ as they are', () => {
    const body = withStackSection('Body', MIDDLE);

    expect(withStackSection(body, { parent: { id: 'T-001', title: "Pay $& or $'" } })).toContain("T-001: Pay $& or $'");
  });

  it('omits missing neighbours and an unknown parent title', () => {
    const section = withStackSection('', { parent: { id: 'T-001' } });

    expect(section).toBe('<!-- fac:stack -->\n## Stack\n\nPart of T-001\n<!-- /fac:stack -->\n');
  });
});
