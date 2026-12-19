import { z } from 'zod';

import { onOneLine } from '../../../config/parsing/one-line.js';
import { type Checked, parseJson } from '../../../config/parsing/zod-issues.js';

/** What the layout agent answered. `layout` is unchecked. */
export type LayoutReply =
  | { readonly kind: 'change'; readonly summary: string; readonly layout: unknown }
  | { readonly kind: 'decline'; readonly reason: string; readonly taskTitle?: string };

const LineSchema = z.string().trim().min(1).transform(onOneLine);

const LayoutReplySchema: z.ZodType<LayoutReply> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('change'), summary: LineSchema, layout: z.unknown() }),
  z.object({ kind: z.literal('decline'), reason: LineSchema, taskTitle: LineSchema.optional() }),
]);

/** Reads the text from the first { to the last }; summary, reason and taskTitle become one line. */
export function parseLayoutReply(text: string): Checked<LayoutReply> {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end < start) {
    return { ok: false, reason: 'no JSON object in the reply' };
  }

  return parseJson(LayoutReplySchema, text.slice(start, end + 1));
}
