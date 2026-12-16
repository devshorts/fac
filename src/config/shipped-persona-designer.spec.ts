import { describe, expect, it } from 'vitest';

import { requiredValue } from '../testing/required-value.js';
import { ShippedConfig } from '../testing/shipped-config.js';

const DESIGNER_PROMPT_PHRASES = [
  'NEEDS_HUMAN: YES for case 3: new or changed screens, layout, interaction, or key bindings',
  'Changed strings, notes, log lines, error messages, CLI help text, command output wording, and README or docs copy alone end with NEEDS_HUMAN: NO',
  'List every changed string for the record',
  'design/<name>.dc.html',
  'design/canvas.json',
  'design-ref/',
  'artifact.boards',
  'kebab-case',
  'never say an artifact was published',
  'a decisions board',
  'Its first line is exactly: Boards: design/',
  'The first item is always "1. Review the boards in design/"',
  '(board: <name>)',
] as const;

describe('shipped designer persona', () => {
  it('ships the settings the default workflow depends on', () => {
    expect(ShippedConfig.load().personas.get('designer')?.writes).toEqual(['design.md']);
  });

  it('ships gate-question instructions', () => {
    expect(ShippedConfig.load().personas.get('designer')?.prompt).toContain('gate.json');
  });

  it('drafts boards and never publishes', () => {
    const designer = requiredValue(ShippedConfig.load().personas.get('designer'), 'designer persona');
    const prompt = designer.prompt.replace(/\s+/g, ' ');

    for (const phrase of DESIGNER_PROMPT_PHRASES) {
      expect(prompt).toContain(phrase);
    }
    expect(prompt).not.toMatch(/mcp__claude-artifacts|publish_version|Publishing the artifact/);
    expect(designer.allowedTools).toEqual([]);
  });

  it('keeps to part 1 of a split task', () => {
    const prompt = ShippedConfig.load().personas.get('designer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('When plan.md has a Parts section');
  });
});
