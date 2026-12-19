import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

async function restricted(source: string): Promise<boolean> {
  const [result] = await new ESLint().lintText(source, { filePath: 'scripts/example.mjs' });

  return result?.messages.some(message => message.ruleId === 'no-restricted-syntax') ?? false;
}

describe('sleep restrictions', () => {
  it.each([
    'sleep(20);',
    'clock.sleep(20);',
    "clock['sleep'](20);",
    "import { setTimeout as delay } from 'node:timers/promises';",
    "import * as timers from 'timers/promises';",
  ])('rejects %s', async source => {
    expect(await restricted(source)).toBe(true);
  });

  it.each(["import { setImmediate } from 'node:timers/promises';", 'setTimeout(cancel, deadline);'])(
    'allows %s',
    async source => {
      expect(await restricted(source)).toBe(false);
    }
  );
});
