import { describe, expect, it } from 'vitest';

import { draftTemplate, parseDraft, parseNewTaskDraft } from './editor-draft.js';

describe('editor drafts', () => {
  it('treats an untouched template as cancelled', () => {
    expect(parseDraft(draftTemplate('Write a reply.'))).toBeUndefined();
  });

  it('keeps what the user wrote and drops the instruction line', () => {
    expect(parseDraft(draftTemplate('Write a reply.', 'Use Redis.\n\nKeep the TTL.'))).toBe('Use Redis.\n\nKeep the TTL.');
  });

  it('splits a new task into title and brief, dropping a heading marker', () => {
    const text = draftTemplate('First line is the title.', '# Add CSV export\n\nReports need a CSV button.');

    expect(parseNewTaskDraft(text)).toEqual({ title: 'Add CSV export', brief: 'Reports need a CSV button.' });
  });
});
