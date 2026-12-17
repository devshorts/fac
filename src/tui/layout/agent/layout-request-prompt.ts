import type { UiLayout } from '../layout-schema.js';
import type { LayoutIssue } from '../layout-validation.js';
import type { PastRequest } from './layout-requests-file.js';

import { DEFAULT_LAYOUT } from '../default-layout.js';
import { layoutJsonSchema } from '../layout-json-schema.js';
import { issueText } from '../layout-problem-text.js';

const REPLY_FORMAT = `Reply with one JSON object and nothing else. To change the layout:

{"kind": "change", "summary": "Moved the task list below the detail.", "layout": {"dashboard": <node>, "taskView": <node or tabs>}}

To change nothing, because the layout cannot do what the request asks (leave out taskTitle unless a widget is missing):

{"kind": "decline", "reason": "No widget shows a clock.", "taskTitle": "Add a clock widget"}`;

/** Everything the layout agent knows: it has no tools to look anything up. */
export function layoutRequestPrompt(input: {
  readonly request: string;
  readonly current: UiLayout;
  readonly past: readonly PastRequest[];
}): string {
  const { request, current, past } = input;

  return [
    section('Request', request),
    ...(past.length === 0 ? [] : [section('Earlier requests, oldest first', pastText(past))]),
    section('The tree on screen', asJson(current)),
    section('The default tree', asJson(DEFAULT_LAYOUT)),
    section('The JSON Schema of a tree', asJson(layoutJsonSchema())),
    section('Reply format', REPLY_FORMAT),
  ].join('\n\n');
}

/** The next message of the same session after a reply that fac could not apply. */
export function rejectedLayoutPrompt(issues: readonly LayoutIssue[]): string {
  const lines = issues.map(issue => `- ${issueText(issue)}`);

  return [
    'fac could not use that reply, so the screen is unchanged. Problems:',
    lines.join('\n'),
    'Fix every problem and reply with the whole JSON object again, in the same format.',
  ].join('\n\n');
}

function pastText(past: readonly PastRequest[]): string {
  const lines = past.map(({ request, result }) => `- Request: ${request}\n  Result: ${result}`);

  return `The person may have changed or undone the tree since; the tree on screen is what counts.\n\n${lines.join('\n')}`;
}

function section(title: string, body: string): string {
  return `## ${title}\n\n${body}`;
}

function asJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
