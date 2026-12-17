import { describe, expect, it } from 'vitest';

import { parseLayoutReply } from './layout-reply.js';

const CHANGE = { kind: 'change', summary: 'Moved the list.', layout: { dashboard: { type: 'pane' } } };

describe('parseLayoutReply', () => {
  it.each([
    { name: 'bare', text: JSON.stringify(CHANGE) },
    { name: 'fenced', text: `\`\`\`json\n${JSON.stringify(CHANGE, null, 2)}\n\`\`\`` },
    { name: 'between sentences', text: `Here it is:\n${JSON.stringify(CHANGE)}\nTell me if it fits.` },
  ])('reads a change that comes $name', ({ text }) => {
    expect(parseLayoutReply(text)).toEqual({ ok: true, value: CHANGE });
  });

  it('puts each text on one line', () => {
    const change = { ...CHANGE, summary: ' Moved\n  the list. ' };
    const decline = { kind: 'decline', reason: 'No\nclock.', taskTitle: 'Add\r\na clock' };

    expect(parseLayoutReply(JSON.stringify(change))).toMatchObject({ value: { summary: 'Moved the list.' } });

    expect(parseLayoutReply(JSON.stringify(decline))).toEqual({
      ok: true,
      value: { kind: 'decline', reason: 'No clock.', taskTitle: 'Add a clock' },
    });
  });

  it('reads a decline without a task', () => {
    const decline = { kind: 'decline', reason: 'A layout has no colors.' };

    expect(parseLayoutReply(JSON.stringify(decline))).toEqual({ ok: true, value: decline });
  });

  it.each([
    { name: 'no object', text: 'I moved the list.', reason: 'no JSON object' },
    { name: 'broken JSON', text: '{"kind": "change",}', reason: 'invalid JSON' },
    { name: 'no summary', text: JSON.stringify({ ...CHANGE, summary: undefined }), reason: 'summary: ' },
    { name: 'a blank summary', text: JSON.stringify({ ...CHANGE, summary: ' ' }), reason: 'summary: ' },
    { name: 'an unknown kind', text: JSON.stringify({ ...CHANGE, kind: 'edit' }), reason: 'kind: ' },
  ])('says what is wrong with $name', ({ text, reason }) => {
    const reply = parseLayoutReply(text);

    expect(reply).toMatchObject({ ok: false });
    expect(reply.ok ? '' : reply.reason).toContain(reason);
  });
});
