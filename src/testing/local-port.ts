import type { AddressInfo } from 'node:net';

import net from 'node:net';
import { onTestFinished } from 'vitest';

/** Starts the server on a free local port and closes it when the test ends. */
export async function listenOnLocalPort(server: net.Server): Promise<number> {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(() => void server.close());

  return (server.address() as AddressInfo).port;
}

/** A local port that nothing listens on. */
export async function closedLocalPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise(resolve => server.close(resolve));

  return port;
}
