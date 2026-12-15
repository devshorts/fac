import { describe, expect, it } from 'vitest';

import { draftTemplate, parseDraft } from './editor-draft.js';

describe('editor drafts', () => {
  it('treats an untouched template as cancelled', () => {
    expect(parseDraft(draftTemplate('Write a reply.'))).toBeUndefined();
  });

  it('keeps what the user wrote and drops the instruction line', () => {
    expect(parseDraft(draftTemplate('Write a reply.', 'Use Redis.\n\nKeep the TTL.'))).toBe(
      'Use Redis.\n\nKeep the TTL.'
    );
  });
});
