import http from 'node:http';

export interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/** An SSE response body read as text chunks. */
export class EventStreamReader {
  private ended = false;
  private text = '';

  private constructor(private readonly reader: ReadableStreamDefaultReader<Uint8Array>) {}

  static async open(url: string): Promise<EventStreamReader> {
    const response = await fetch(url);
    if (response.body === null) {
      throw new Error(`no body from ${url}`);
    }

    return new EventStreamReader(response.body.getReader());
  }

  cancel(): Promise<void> {
    return this.reader.cancel();
  }

  /** Reads until the received text contains `needle`; throws after timeoutMs. */
  async waitFor(needle: string, timeoutMs: number): Promise<string> {
    await this.readWhile(() => !this.text.includes(needle), timeoutMs);
    if (!this.text.includes(needle)) {
      throw new Error(`no "${needle}" in ${timeoutMs} ms; got ${JSON.stringify(this.text)}`);
    }

    return this.text;
  }

  /** Reads until the server ends the stream; throws after timeoutMs. */
  async waitForEnd(timeoutMs: number): Promise<void> {
    await this.readWhile(() => !this.ended, timeoutMs);
    if (!this.ended) {
      throw new Error(`stream still open after ${timeoutMs} ms`);
    }
  }

  private async readWhile(condition: () => boolean, timeoutMs: number): Promise<void> {
    const timeout = new Promise<'timeout'>(resolve =>
      setTimeout(() => {
        resolve('timeout');
      }, timeoutMs)
    );

    const decoder = new TextDecoder();
    while (condition()) {
      const next = await Promise.race([this.reader.read().catch(() => ({ done: true, value: undefined })), timeout]);
      if (next === 'timeout') {
        return;
      }
      if (next.done) {
        this.ended = true;

        return;
      }
      this.text += decoder.decode(next.value, { stream: true });
    }
  }
}

/** Plain node:http requests, for headers fetch will not send (Host) and for any method. */
export function rawRequest(url: string, options: { method?: string; host?: string } = {}): Promise<RawResponse> {
  const target = new URL(url);

  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: options.method ?? 'GET',
        headers: options.host === undefined ? {} : { host: options.host },
      },
      response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (body += chunk));

        response.on('end', () => {
          resolve({ status: response.statusCode ?? 0, headers: response.headers, body });
        });
      }
    );

    request.on('error', reject);
    request.end();
  });
}
