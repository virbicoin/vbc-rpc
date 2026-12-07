/**
 * A JSON-RPC node on a local port for the tests: it answers what the test tells it to and
 * counts what it was asked.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** What the node answers to one request: a result, a JSON-RPC error, or an HTTP error. */
export type Reply = { result: unknown } | { error: unknown } | { httpStatus: number };

export interface FakeNode {
  url: string;
  /** How many times each method was asked. */
  calls: Record<string, number>;
  /** How many requests arrived in all. */
  total(): number;
  close(): Promise<void>;
}

/** The answers of a node that is up. */
export const HEALTHY: Record<string, unknown> = {
  web3_clientVersion: 'Gvbc/v1.9.41-stable/linux-amd64/go1.22.5',
  eth_blockNumber: '0x34b818',
  net_peerCount: '0x19',
  net_listening: true,
};

export const healthy = (method: string): Reply => ({ result: HEALTHY[method] });

/** Starts a node. `answer` gets the method and how many times it has been asked, this one included. */
export async function startFakeNode(
  answer: (method: string, call: number) => Reply = healthy
): Promise<FakeNode> {
  const calls: Record<string, number> = {};
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const { id, method } = JSON.parse(body) as { id: number; method: string };
      const call = (calls[method] ?? 0) + 1;
      calls[method] = call;
      const reply = answer(method, call);
      if ('httpStatus' in reply) {
        res.writeHead(reply.httpStatus).end('the node failed at /var/lib/node/chaindata');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id, ...reply }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    total: () => Object.values(calls).reduce((sum, count) => sum + count, 0),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** A local port nothing listens on. */
export async function closedPort(): Promise<number> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
