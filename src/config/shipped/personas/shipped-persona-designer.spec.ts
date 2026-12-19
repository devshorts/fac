import { describe, expect, it } from 'vitest';

import { requiredValue } from '../../../testing/required-value.js';
import { ShippedConfig } from '../../../testing/shipped-config.js';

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

const DIRECTION_PHRASES = [
  'draft 2 or 3 clearly different directions',
  'each on its own board named direction-<name>',
  'List the direction boards first in artifact.boards',
  'The first gate question is single-select and asks which direction to build',
  'your recommendation first',
  'end every description with (board: <name>)',
  'give every option a text `preview`',
  'It counts toward the limit of 4',
  'Draw the States boards in the recommended direction only',
  'approving builds it',
] as const;

const SETTLED_PHRASES = [
  'rewrite design.md for that direction',
  'a ## Chosen direction section that names the direction and its board file',
  'redraw the States boards in it',
  'When the reply settles every question and asks for no other change, end with NEEDS_HUMAN: NO',
  'otherwise end with NEEDS_HUMAN: YES',
] as const;

/** The prompt on one line, so a phrase matches across line breaks. */
function designerPrompt(): string {
  return requiredValue(ShippedConfig.load().personas.get('designer'), 'designer persona').prompt.replace(/\s+/g, ' ');
}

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

  it.each(DIRECTION_PHRASES)('asks for two or three directions with a board and preview each: %s', phrase => {
    expect(designerPrompt()).toContain(phrase);
  });

  it('skips directions only without visual latitude', () => {
    const prompt = designerPrompt();

    expect(prompt).toContain('layout, density, colour, typography, glyphs, iconography, or motion');
    expect(prompt).toContain('Skip the directions only when the change has no visual latitude');
    expect(prompt).toContain('say why in one sentence in design.md');
  });

  it.each(SETTLED_PHRASES)('ends without a gate once the reply settles the direction: %s', phrase => {
    expect(designerPrompt()).toContain(phrase);
  });

  it('leaves publishing to the workflow', () => {
    expect(designerPrompt()).toContain('the workflow publishes the boards after you finish');
  });
});
