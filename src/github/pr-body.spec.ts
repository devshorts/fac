import { describe, expect, it } from 'vitest';

import { buildPrBody, capText, PR_BODY_MAX_CHARS, PR_BODY_TRUNCATION_NOTE, type PrBodyInput } from './pr-body.js';

const CLOSING = 'Task T-027: the full plan lives in the task folder, .factory/tasks/T-027/.';
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function body(input: Partial<PrBodyInput>): string {
  return buildPrBody({ taskId: 'T-027', taskFolder: '.factory/tasks/T-027', prose: '', artifactUrls: [], ...input });
}

describe('buildPrBody', () => {
  it('passes a short description through', () => {
    const desc = 'We cap the body.\n\nReviewers see four paragraphs.';

    expect(body({ prose: desc, artifactUrls: ['u'] })).toBe(`${desc}\n\n## Artifacts\n\n- u\n\n${CLOSING}`);
  });

  it('adds Artifacts only when urls exist', () => {
    expect(body({ prose: 'Text.' })).toBe(`Text.\n\n${CLOSING}`);
    expect(body({ prose: 'Text.', artifactUrls: ['a', 'b'] })).toBe(`Text.\n\n## Artifacts\n\n- a\n- b\n\n${CLOSING}`);
  });

  it('trims trailing whitespace from the prose', () => {
    expect(body({ prose: 'Text.\n\n  \n' })).toBe(`Text.\n\n${CLOSING}`);
  });

  it('omits empty prose', () => {
    expect(body({ prose: '', artifactUrls: ['u'] })).toBe(`## Artifacts\n\n- u\n\n${CLOSING}`);
    expect(body({ prose: '  \n' })).toBe(CLOSING);
  });

  it.each([
    ['no artifacts', { prose: 'Text.' }],
    ['artifacts', { prose: 'Text.', artifactUrls: ['u'] }],
    ['truncated prose', { prose: 'x'.repeat(70_000) }],
  ])('ends with the task line with %s', (_label, input) => {
    expect(body(input).endsWith(`\n\n${CLOSING}`)).toBe(true);
  });

  it('cuts long prose so the body stays within the cap', () => {
    const result = body({ prose: 'x'.repeat(70_000), artifactUrls: ['u'] });

    expect(result.length).toBeLessThanOrEqual(PR_BODY_MAX_CHARS);
    expect(result).toContain(`${PR_BODY_TRUNCATION_NOTE}\n\n## Artifacts\n\n- u\n\n${CLOSING}`);
  });

  it('keeps the cap when artifact links fill the budget', () => {
    const urls = Array.from(
      { length: 2_000 },
      (_, index) => `https://claude.ai/artifact/${String(index).padStart(13, '0')}`
    );

    const result = body({ prose: 'x'.repeat(70_000), artifactUrls: urls });

    expect(urls[0]).toHaveLength(40);
    expect(result.length).toBeLessThanOrEqual(PR_BODY_MAX_CHARS);
    expect(result.endsWith(CLOSING)).toBe(true);
    expect(result).toContain(`- ${urls[0]}\n`);
    expect(result).not.toContain(urls[1_999]);
  });
});

describe('capText', () => {
  const note = PR_BODY_TRUNCATION_NOTE;

  it('returns text unchanged when it fits', () => {
    expect(capText('short', { maxChars: 10, note })).toBe('short');
  });

  it('cuts on a grapheme boundary', () => {
    const kept = PR_BODY_MAX_CHARS - note.length - 2 - 1;
    const text = 'a'.repeat(kept) + '😀' + '中'.repeat(100);

    const result = capText(text, { maxChars: PR_BODY_MAX_CHARS, note });

    expect(result.length).toBeLessThanOrEqual(PR_BODY_MAX_CHARS);
    expect(result.endsWith(`\n\n${note}`)).toBe(true);
    expect(result).not.toMatch(LONE_SURROGATE);
    expect(result).toBe('a'.repeat(kept) + '\n\n' + note);
  });

  it('never splits an emoji at the cut point', () => {
    const text = 'a'.repeat(9) + '👍🏽' + 'b'.repeat(100);

    const result = capText(text, { maxChars: 11 + note.length + 2, note });

    expect(result).toBe('a'.repeat(9) + '\n\n' + note);
  });

  it('throws RangeError when maxChars cannot hold the note', () => {
    expect(() => capText('x'.repeat(100), { maxChars: note.length + 1, note })).toThrow(RangeError);
  });
});
