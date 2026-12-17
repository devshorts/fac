import { describe, expect, it } from 'vitest';

import { resolveEditor } from './process.environment.js';

describe('resolveEditor', () => {
  it.each([
    { source: { VISUAL: 'nvim', EDITOR: 'nano' }, editor: 'nvim' },
    { source: { VISUAL: 'nvim' }, editor: 'nvim' },
    { source: { VISUAL: '', EDITOR: 'vim' }, editor: 'vim' },
    { source: { VISUAL: '  ', EDITOR: 'code --wait' }, editor: 'code --wait' },
    { source: { VISUAL: '', EDITOR: '' }, editor: 'vi' },
    { source: { EDITOR: '  ' }, editor: 'vi' },
    { source: {}, editor: 'vi' },
  ])('gives $editor for $source', ({ source, editor }) => {
    expect(resolveEditor(source)).toBe(editor);
  });
});
