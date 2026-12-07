/**
 * GET /api/nodes and GET /api/nodes/:name as Next.js calls them, against a node on a local port.
 * The route modules read NODES when they are loaded, so they are imported after it is set.
 */
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import { CLIENT_LIMIT, resetRateLimits } from '../src/app/api/nodes/rate-limit.ts';
import { STATUS_TTL_MS, getNodeStatus } from '../src/app/api/nodes/status.ts';
import { HEALTHY, closedPort, healthy, startFakeNode } from './fake-node.ts';
import type { FakeNode, Reply } from './fake-node.ts';

type ListHandler = (request: Request) => Promise<Response>;
type StatusHandler = (
  request: Request,
  context: { params: Promise<{ NODE_NAME: string }> }
) => Promise<Response>;

const UP = {
  clientVersion: HEALTHY.web3_clientVersion,
  blockHeight: 3_455_000,
  peers: 25,
  isServerRunning: true,
};

let node: FakeNode;
let answer: (method: string, call: number) => Reply;
let downUrl: string;
let listNodes: ListHandler;
let nodeStatus: StatusHandler;

let clients = 0;
/** A client of its own for every test: the rate limit counts per address. */
const freshClient = () => `203.0.113.${(clients += 1)}`;

const list = (client: string) =>
  listNodes(new Request('https://rpc.example/api/nodes', { headers: { 'x-client-ip': client } }));

const status = (name: string, client: string) =>
  nodeStatus(
    new Request(`https://rpc.example/api/nodes/${encodeURIComponent(name)}`, {
      headers: { 'x-client-ip': client },
    }),
    { params: Promise.resolve({ NODE_NAME: name }) }
  );

before(async () => {
  node = await startFakeNode((method, call) => answer(method, call));
  downUrl = `http://127.0.0.1:${await closedPort()}/private-path`;
  process.env.NODES = JSON.stringify({ 'Node 1': node.url, 'Node 2': node.url, Down: downUrl });
  listNodes = ((await import('../src/app/api/nodes/route.ts')) as { GET: ListHandler }).GET;
  nodeStatus = (
    (await import('../src/app/api/nodes/[NODE_NAME]/route.ts')) as { GET: StatusHandler }
  ).GET;
});
after(() => node.close());

beforeEach(() => {
  answer = healthy;
  for (const method of Object.keys(node.calls)) delete node.calls[method];
  getNodeStatus.clear();
  resetRateLimits();
  mock.method(console, 'error', () => {});
  mock.method(console, 'warn', () => {});
});
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

describe('GET /api/nodes', () => {
  it('lists the names of the nodes and nothing of their addresses', async () => {
    const response = await list(freshClient());
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), ['Node 1', 'Node 2', 'Down']);
    for (const detail of ['http', '127.0.0.1', 'private-path']) {
      assert.ok(!text.includes(detail), `the list holds "${detail}"`);
    }
    assert.equal(node.total(), 0);
  });
});

describe('GET /api/nodes/:name', () => {
  it('answers the status the node gave', async () => {
    const response = await status('Node 1', freshClient());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), UP);
  });

  it('answers 404 for a name that is not configured, without asking a node', async () => {
    const response = await status('Node 9', freshClient());
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Node not found' });
    assert.equal(node.total(), 0);
  });

  it('asks the node once for many requests, at the same time or one after another', async () => {
    const client = freshClient();
    const together = await Promise.all(
      Array.from({ length: 20 }, (_, i) => status('Node 1', i % 2 ? client : freshClient()))
    );
    for (const response of together) assert.deepEqual(await response.json(), UP);
    for (let i = 0; i < 20; i++) await status('Node 1', client);

    // forty requests cost the node its four questions once, not a hundred and sixty requests
    assert.equal(node.total(), 4);

    // another node is read by itself
    await status('Node 2', client);
    assert.equal(node.total(), 8);
  });

  it('asks the node again when its status is STATUS_TTL_MS old', async () => {
    mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    const client = freshClient();
    await status('Node 1', client);
    mock.timers.tick(STATUS_TTL_MS - 1);
    await status('Node 1', client);
    assert.equal(node.total(), 4);

    answer = (method) => (method === 'eth_blockNumber' ? { result: '0x34b819' } : healthy(method));
    mock.timers.tick(1);
    const response = await status('Node 1', client);
    assert.equal(node.total(), 8);
    assert.equal((await response.json()).blockHeight, 3_455_001);
  });

  it('refuses a client over the rate limit before it reaches a node', async () => {
    const client = freshClient();
    for (let i = 0; i < CLIENT_LIMIT - 1; i++) {
      assert.equal((await status('Node 1', client)).status, 200);
    }
    // the list counts in the same limit
    assert.equal((await list(client)).status, 200);

    getNodeStatus.clear();
    const asked = node.total();
    for (const refused of [await status('Node 1', client), await list(client)]) {
      assert.equal(refused.status, 429);
      assert.deepEqual(await refused.json(), { error: 'Too many requests' });
      assert.ok(Number(refused.headers.get('Retry-After')) >= 1);
    }
    assert.equal(node.total(), asked, 'a refused request reached the node');

    // the limit is per client
    assert.equal((await status('Node 1', freshClient())).status, 200);
  });

  it('gives away nothing about a node that answers errors', async () => {
    answer = () => ({
      error: { code: -32000, message: 'leveldb: /var/lib/node/chaindata is corrupted' },
    });
    const response = await status('Node 1', freshClient());
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), {
      clientVersion: null,
      blockHeight: null,
      peers: null,
      isServerRunning: false,
    });
    for (const detail of ['leveldb', 'chaindata', '127.0.0.1', 'http']) {
      assert.ok(!text.includes(detail), `the answer holds "${detail}"`);
    }
  });

  it('gives away nothing about a node that cannot be reached', async () => {
    const logged = mock.method(console, 'error', () => {});
    // three tries of each question, a second and two seconds apart
    const response = await status('Down', freshClient());
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), {
      clientVersion: null,
      blockHeight: null,
      peers: null,
      isServerRunning: false,
    });
    for (const detail of ['private-path', '127.0.0.1', 'ECONNREFUSED', 'fetch failed']) {
      assert.ok(!text.includes(detail), `the answer holds "${detail}"`);
    }
    // the failures are in the server log
    assert.equal(logged.mock.callCount(), 4);
  });
});
