import { describe, expect, it } from 'vitest';

import { CHECK_COMMAND_FORBIDDEN, checkCommandOf, parseCheckCommand } from './check-command.js';

const SCRIPT_HINT =
  'join plain commands with && and move pipes, redirects and substitutions into a script, such as a package.json script';

describe('parseCheckCommand', () => {
  it('splits on && into trimmed segments', () => {
    expect(parseCheckCommand('pnpm check && pnpm build')).toEqual({ ok: true, segments: ['pnpm check', 'pnpm build'] });
    expect(parseCheckCommand('  pnpm check  ')).toEqual({ ok: true, segments: ['pnpm check'] });
    expect(parseCheckCommand('a&&b && c')).toEqual({ ok: true, segments: ['a', 'b', 'c'] });
  });

  it.each(CHECK_COMMAND_FORBIDDEN.map((c) => [c]))('rejects the forbidden character %j', (c) => {
    expect(parseCheckCommand(`pnpm check ${c} x`)).toEqual({
      ok: false,
      reason: `contains ${JSON.stringify(c)}; ${SCRIPT_HINT}`,
    });
  });

  it('reports the first forbidden character in list order', () => {
    expect(parseCheckCommand('a > b | c')).toEqual({ ok: false, reason: `contains "|"; ${SCRIPT_HINT}` });
  });

  it('rejects empty segments', () => {
    for (const command of ['a && ', '&& a', 'a && && b']) {
      expect(parseCheckCommand(command)).toEqual({ ok: false, reason: 'has an empty command next to &&' });
    }
  });

  it('rejects a blank command', () => {
    expect(parseCheckCommand('')).toEqual({ ok: false, reason: 'is empty' });
    expect(parseCheckCommand('   ')).toEqual({ ok: false, reason: 'is empty' });
  });
});

describe('checkCommandOf', () => {
  it('returns the trimmed value, or undefined when absent or blank', () => {
    expect(checkCommandOf({})).toBeUndefined();
    expect(checkCommandOf({ check: '' })).toBeUndefined();
    expect(checkCommandOf({ check: '   ' })).toBeUndefined();
    expect(checkCommandOf({ check: ' pnpm check ' })).toBe('pnpm check');
    expect(checkCommandOf({ deploy: 'x' })).toBeUndefined();
  });
});
