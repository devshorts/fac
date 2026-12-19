import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../../../testing/shipped-config.js';
import { requireLayoutPersona } from '../../personas/layout-persona.js';

const LAYOUT_EDITOR_PROMPT_PHRASES = [
  'Change only what the request asks and keep the rest of the tree',
  'Use only the widgets and views in the schema',
  "`ratio` is always the first child's share",
  'needs a widget that does not exist',
  'Say which in `reason`',
  'also give `taskTitle`',
  'Write `summary` as one short sentence',
  'Reply with one JSON object',
] as const;

describe('shipped layout-editor persona', () => {
  it('is the layout persona and has no tools', () => {
    expect(requireLayoutPersona(ShippedConfig.load())).toMatchObject({
      name: 'layout-editor',
      runner: 'claude',
      permissions: 'none',
    });
  });

  it('must keep to the request and the schema', () => {
    const prompt = ShippedConfig.load().personas.get('layout-editor')?.prompt.replace(/\s+/g, ' ');

    for (const phrase of LAYOUT_EDITOR_PROMPT_PHRASES) {
      expect(prompt).toContain(phrase);
    }
  });
});
