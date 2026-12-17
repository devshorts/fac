import { describe, expect, it } from 'vitest';

import { resolveEditor, takeLinearApiKey } from './process.environment.js';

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

describe('takeLinearApiKey', () => {
  it('returns the trimmed key and removes it from the environment', () => {
    const environment = { LINEAR_API_KEY: ' lin_api_1\n', PATH: '/bin' };

    expect(takeLinearApiKey(environment)).toBe('lin_api_1');
    expect(environment).toEqual({ PATH: '/bin' });
  });

  it.each([{ environment: {} }, { environment: { LINEAR_API_KEY: '' } }, { environment: { LINEAR_API_KEY: '  ' } }])(
    'gives undefined for $environment',
    ({ environment }) => {
      expect(takeLinearApiKey(environment)).toBeUndefined();
      expect(environment).toEqual({});
    }
  );
});
