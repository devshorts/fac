import type { Issue, LinearError } from '@linear/sdk';

import type { Ticket, TicketSource } from './ticket-source.js';

import { errorMessage, FactoryError } from '../engine/errors.js';
import { TicketRefSchema } from '../tasks/task-state.js';

export interface LinearTicketSourceOptions {
  readonly apiKey: string | undefined;
  /** Default: the SDK's own endpoint. Tests pass a local server. */
  readonly apiUrl?: string;
}

type LinearSdk = typeof import('@linear/sdk');

const NOT_FOUND = /entity not found|could not find referenced/i;

/** Reads Linear issues with a personal API key. The key never appears in an error. */
export class LinearTicketSource implements TicketSource {
  constructor(private readonly options: LinearTicketSourceOptions) {}

  async read(ticketId: string): Promise<Ticket> {
    const { apiKey, apiUrl } = this.options;
    if (apiKey === undefined) {
      throw new FactoryError('LINEAR_API_KEY is not set. Export a Linear API key in it and run the command again.');
    }

    // Loaded here because the SDK is several megabytes and no other command needs it.
    const sdk = await import('@linear/sdk');
    try {
      return ticketOf(await new sdk.LinearClient({ apiKey, apiUrl }).issue(ticketId));
    } catch (error) {
      throw new FactoryError(failureMessage(sdk, error, { ticketId, apiKey }));
    }
  }
}

function ticketOf({ identifier, title, description, url }: Issue): Ticket {
  const ref = TicketRefSchema.safeParse({ source: 'Linear', id: identifier, url });
  if (!ref.success) {
    throw new Error('it sent a ticket without a usable id or url');
  }

  return { ref: ref.data, title, description: description ?? '' };
}

function failureMessage(sdk: LinearSdk, error: unknown, request: { ticketId: string; apiKey: string }): string {
  const { ticketId, apiKey } = request;
  if (error instanceof sdk.LinearError) {
    if (isRejectedKey(sdk, error)) {
      return 'Linear rejected LINEAR_API_KEY. Check that the key is valid.';
    }
    if (NOT_FOUND.test(error.message)) {
      return `Linear has no ticket ${ticketId} that this key can read. Check the id.`;
    }
  }

  // The key goes first: it may itself hold a line break.
  const [reason = ''] = reasonOf(sdk, error)
    .replaceAll(apiKey, '***')
    .trim()
    .split(/[\r\n]/);

  return `Could not read ${ticketId} from Linear: ${reason.replace(/\.$/, '')}. Try again later.`;
}

/** The SDK also types every other 4xx answer without an error type as an authentication error. */
function isRejectedKey(sdk: LinearSdk, error: LinearError): boolean {
  return error.status === 401 || error.errors?.[0]?.type === sdk.LinearErrorType.AuthenticationError;
}

function reasonOf(sdk: LinearSdk, error: unknown): string {
  const graphqlMessage = error instanceof sdk.LinearError ? error.errors?.[0]?.message : undefined;

  return graphqlMessage ?? errorMessage(error);
}
