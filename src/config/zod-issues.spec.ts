import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { firstIssue, parseJson } from './zod-issues.js';

const PointSchema = z.object({ x: z.number(), y: z.number() });

describe('parseJson', () => {
  it('returns the parsed value when the JSON matches the schema', () => {
    expect(parseJson(PointSchema, '{"x":1,"y":2}')).toEqual({ ok: true, value: { x: 1, y: 2 } });
  });

  it('reports invalid JSON with the parser message', () => {
    const result = parseJson(PointSchema, '{nope');

    expect(result.ok ? '' : result.reason).toMatch(/^invalid JSON: /);
  });

  it('reports the first schema issue with its path', () => {
    const result = parseJson(PointSchema, '{"x":1,"y":"two"}');

    expect(result.ok ? '' : result.reason).toMatch(/^y: /);
  });
});

describe('firstIssue', () => {
  it('gives the bare message when the issue applies to the whole document', () => {
    const parsed = PointSchema.safeParse(3);

    expect(parsed.success ? '' : firstIssue(parsed.error)).toBe(parsed.error?.issues[0]?.message);
  });
});
