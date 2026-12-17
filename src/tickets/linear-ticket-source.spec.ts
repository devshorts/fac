import http from 'node:http';
import { describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { closedLocalPort, listenOnLocalPort } from '../testing/local-port.js';
import { LinearTicketSource } from './linear-ticket-source.js';

const API_KEY = 'lin_api_secret';

/** The fields of an issue that the SDK needs to read one, and those fac uses. */
const ISSUE = {
  id: '2174add1-f7c8-44e3-bbf3-2d60b5ea8bc9',
  identifier: 'ENG-123',
  title: 'Fix login timeout',
  description: 'Sessions expire after **5 min**.',
  url: 'https://linear.app/acme/issue/ENG-123/fix-login-timeout',
  sharedAccess: { isShared: false, sharedWithCount: 0, sharedWithUsers: [], disallowedIssueFields: [] },
  reactions: [],
};

const NOT_FOUND = {
  message: 'Entity not found: Issue',
  extensions: {
    type: 'invalid input',
    userError: true,
    userPresentableMessage: 'Could not find referenced Issue.',
  },
};

interface Answer {
  readonly status?: number;
  readonly body: unknown;
}

/** A local server in place of Linear's endpoint that gives every request the same answer. */
class LinearStub {
  readonly requests: { authorization: string | undefined; body: string }[] = [];

  private constructor(
    readonly apiUrl: string,
    server: http.Server,
    answer: Answer
  ) {
    server.on('request', (request: http.IncomingMessage, response: http.ServerResponse) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString()));

      request.on('end', () => {
        this.requests.push({ authorization: request.headers.authorization, body });
        response.writeHead(answer.status ?? 200, { 'Content-Type': 'application/json', Connection: 'close' });
        response.end(JSON.stringify(answer.body));
      });
    });
  }

  static async start(answer: Answer): Promise<LinearStub> {
    const server = http.createServer();
    const port = await listenOnLocalPort(server);

    return new LinearStub(`http://127.0.0.1:${port}/graphql`, server, answer);
  }
}

async function failureOf(source: LinearTicketSource, ticketId: string): Promise<string> {
  const error: unknown = await source.read(ticketId).catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(FactoryError);
  const { message } = error as FactoryError;
  expect(message).not.toContain('\n');

  return message;
}

describe('LinearTicketSource', () => {
  it('reads the title, description and link of a ticket', async () => {
    const stub = await LinearStub.start({ body: { data: { issue: ISSUE } } });

    const ticket = await new LinearTicketSource({ apiKey: API_KEY, apiUrl: stub.apiUrl }).read('ENG-123');

    expect(ticket).toEqual({
      ref: { source: 'Linear', id: 'ENG-123', url: ISSUE.url },
      title: 'Fix login timeout',
      description: 'Sessions expire after **5 min**.',
    });

    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]?.authorization).toBe(API_KEY);
    expect(JSON.parse(stub.requests[0]?.body ?? '')).toMatchObject({ variables: { id: 'ENG-123' } });
  });

  it('gives an empty description for a ticket without one', async () => {
    const stub = await LinearStub.start({ body: { data: { issue: { ...ISSUE, description: null } } } });

    const ticket = await new LinearTicketSource({ apiKey: API_KEY, apiUrl: stub.apiUrl }).read('ENG-123');

    expect(ticket.description).toBe('');
  });

  it('asks for a key when there is none', async () => {
    expect(await failureOf(new LinearTicketSource({ apiKey: undefined }), 'ENG-123')).toBe(
      'LINEAR_API_KEY is not set. Export a Linear API key in it and run the command again.'
    );
  });

  it.each([
    {
      name: 'an unknown ticket',
      answer: { body: { data: null, errors: [NOT_FOUND] } },
      expected: 'Linear has no ticket ENG-999 that this key can read. Check the id.',
    },
    {
      name: 'a rejected key',
      answer: { status: 401, body: { errors: [{ message: 'Authentication required' }] } },
      expected: 'Linear rejected LINEAR_API_KEY. Check that the key is valid.',
    },
    {
      name: 'a rejected key reported by type',
      answer: {
        status: 400,
        body: { errors: [{ message: 'Authentication failed', extensions: { type: 'authentication error' } }] },
      },
      expected: 'Linear rejected LINEAR_API_KEY. Check that the key is valid.',
    },
    {
      name: 'a request Linear refuses for another reason',
      answer: { status: 400, body: { errors: [{ message: 'Query too complex\nSplit it' }] } },
      expected: 'Could not read ENG-999 from Linear: Query too complex. Try again later.',
    },
    {
      name: 'a ticket whose url is not a web link',
      answer: { body: { data: { issue: { ...ISSUE, url: 'javascript:alert(1)' } } } },
      expected: 'Could not read ENG-999 from Linear: it sent a ticket without a usable id or url. Try again later.',
    },
  ])('says what to do about $name', async ({ answer, expected }) => {
    const { apiUrl } = await LinearStub.start(answer);

    expect(await failureOf(new LinearTicketSource({ apiKey: API_KEY, apiUrl }), 'ENG-999')).toBe(expected);
  });

  it('reports a server error', async () => {
    const { apiUrl } = await LinearStub.start({ status: 500, body: {} });

    expect(await failureOf(new LinearTicketSource({ apiKey: API_KEY, apiUrl }), 'ENG-123')).toMatch(
      /^Could not read ENG-123 from Linear: .*500.*\. Try again later\.$/
    );
  });

  it('reports a server it cannot reach', async () => {
    const apiUrl = `http://127.0.0.1:${await closedLocalPort()}/graphql`;

    expect(await failureOf(new LinearTicketSource({ apiKey: API_KEY, apiUrl }), 'ENG-123')).toMatch(
      /^Could not read ENG-123 from Linear: .+\. Try again later\.$/
    );
  });

  it('keeps a key that Linear echoes out of the message', async () => {
    const { apiUrl } = await LinearStub.start({
      status: 500,
      body: { errors: [{ message: `Bad token ${API_KEY}, again ${API_KEY}` }] },
    });

    expect(await failureOf(new LinearTicketSource({ apiKey: API_KEY, apiUrl }), 'ENG-123')).toBe(
      'Could not read ENG-123 from Linear: Bad token ***, again ***. Try again later.'
    );
  });

  it('keeps a key that is no valid header out of the message', async () => {
    const { apiUrl } = await LinearStub.start({ body: {} });
    const message = await failureOf(new LinearTicketSource({ apiKey: 'lin_first\nlin_second', apiUrl }), 'ENG-123');

    expect(message).toMatch(/^Could not read ENG-123 from Linear: /);
    expect(message).not.toMatch(/lin_first|lin_second/);
  });
});
