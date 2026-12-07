import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import {
  STATUS_TTL_MS,
  createStatusCache,
  nodeStatusResponse,
  readNodeStatus,
} from '../src/app/api/nodes/status.ts';
import type { NodeStatus } from '../src/app/api/nodes/status.ts';
import { closedPort, healthy, startFakeNode } from './fake-node.ts';
import type { FakeNode, Reply } from './fake-node.ts';

const UP: NodeStatus = {
  clientVersion: 'Gvbc/v1.9.41-stable/linux-amd64/go1.22.5',
  blockHeight: 3_455_000,
  peers: 25,
  isServerRunning: true,
};

describe('readNodeStatus', () => {
  let answer: (method: string, call: number) => Reply;
  let node: FakeNode;

  before(async () => {
    node = await startFakeNode((method, call) => answer(method, call));
  });
  after(() => node.close());
  beforeEach(() => {
    answer = healthy;
    for (const method of Object.keys(node.calls)) delete node.calls[method];
    mock.method(console, 'error', () => {});
  });
  afterEach(() => mock.restoreAll());

  it('asks the node four questions, once each', async () => {
    assert.deepEqual(await readNodeStatus('main', node.url), UP);
    assert.deepEqual(node.calls, {
      web3_clientVersion: 1,
      eth_blockNumber: 1,
      net_peerCount: 1,
      net_listening: 1,
    });
  });

  it('gives 0 for a quantity of zero and null for one the node did not give', async () => {
    answer = (method) =>
      method === 'net_peerCount'
        ? { result: '0x0' }
        : method === 'eth_blockNumber'
          ? { error: { code: -32000, message: 'the database at /var/lib/node is busy' } }
          : healthy(method);
    const status = await readNodeStatus('main', node.url);
    assert.equal(status.peers, 0);
    assert.equal(status.blockHeight, null);
    // net_listening answered, so the node is running
    assert.equal(status.isServerRunning, true);
  });

  it('takes a node without net_listening as running when it answered its block number', async () => {
    answer = (method) =>
      method === 'net_listening'
        ? { error: { code: -32601, message: 'Method not found' } }
        : healthy(method);
    assert.equal((await readNodeStatus('main', node.url)).isServerRunning, true);

    answer = (method) =>
      method === 'net_listening' || method === 'eth_blockNumber'
        ? { error: { code: -32601, message: 'Method not found' } }
        : healthy(method);
    assert.equal((await readNodeStatus('main', node.url)).isServerRunning, false);
  });

  it('takes a node that says it is not listening as not running', async () => {
    answer = (method) => (method === 'net_listening' ? { result: false } : healthy(method));
    assert.deepEqual(await readNodeStatus('main', node.url), { ...UP, isServerRunning: false });
  });

  it('tries a question again after a failure', async () => {
    answer = (method, call) =>
      method === 'eth_blockNumber' && call < 3 ? { httpStatus: 502 } : healthy(method);
    assert.deepEqual(await readNodeStatus('main', node.url, { backoffMs: 1 }), UP);
    assert.equal(node.calls.eth_blockNumber, 3);
    assert.equal(node.calls.net_peerCount, 1);
  });

  it('gives up after the configured tries and answers what it knows', async () => {
    const error = mock.method(console, 'error', () => {});
    answer = (method) => (method === 'net_peerCount' ? { httpStatus: 500 } : healthy(method));
    const status = await readNodeStatus('main', node.url, { retries: 1, backoffMs: 1 });
    assert.deepEqual(status, { ...UP, peers: null });
    assert.equal(node.calls.net_peerCount, 2);
    // the failure is in the server log
    assert.equal(error.mock.callCount(), 1);
  });

  it('answers nulls and "not running" for a node that cannot be reached', async () => {
    const error = mock.method(console, 'error', () => {});
    const url = `http://127.0.0.1:${await closedPort()}`;
    const status = await readNodeStatus('main', url, { retries: 0 });
    assert.deepEqual(status, {
      clientVersion: null,
      blockHeight: null,
      peers: null,
      isServerRunning: false,
    });
    assert.equal(error.mock.callCount(), 4);
  });
});

describe('createStatusCache', () => {
  /** A reader that answers when the test says so, and a clock the test moves. */
  function setup() {
    let time = 1_000_000;
    const pending: Array<{
      resolve: (status: NodeStatus) => void;
      reject: (error: Error) => void;
    }> = [];
    const read = mock.fn(
      (_nodeName: string, _nodeUrl: string) =>
        new Promise<NodeStatus>((resolve, reject) => {
          pending.push({ resolve, reject });
        })
    );
    const status = createStatusCache(read, () => time);
    return {
      read,
      status,
      pending,
      advance: (ms: number) => {
        time += ms;
      },
    };
  }

  it('reads a node once for the clients that ask at the same time', async () => {
    const { read, status, pending } = setup();
    const answers = [status('main', 'http://a'), status('main', 'http://a')];
    assert.equal(read.mock.callCount(), 1);
    pending[0]?.resolve(UP);
    assert.deepEqual(await Promise.all(answers), [UP, UP]);
  });

  it('keeps sharing a read that is under way, however long it takes', async () => {
    const { read, status, pending, advance } = setup();
    const first = status('main', 'http://a');
    advance(STATUS_TTL_MS * 4);
    const second = status('main', 'http://a');
    assert.equal(read.mock.callCount(), 1);
    pending[0]?.resolve(UP);
    assert.deepEqual(await Promise.all([first, second]), [UP, UP]);
  });

  it('answers from memory until the answer is STATUS_TTL_MS old, then reads again', async () => {
    const { read, status, pending, advance } = setup();
    const first = status('main', 'http://a');
    // the read takes two seconds; the age counts from its end
    advance(2_000);
    pending[0]?.resolve(UP);
    await first;

    advance(STATUS_TTL_MS - 1);
    assert.deepEqual(await status('main', 'http://a'), UP);
    assert.equal(read.mock.callCount(), 1);

    advance(1);
    const later = status('main', 'http://a');
    assert.equal(read.mock.callCount(), 2);
    pending[1]?.resolve({ ...UP, blockHeight: 3_455_001 });
    assert.equal((await later).blockHeight, 3_455_001);
  });

  it('reads every node by itself', () => {
    const { read, status } = setup();
    status('main', 'http://a');
    status('backup', 'http://b');
    status('main', 'http://a');
    assert.deepEqual(
      read.mock.calls.map((call) => call.arguments),
      [
        ['main', 'http://a'],
        ['backup', 'http://b'],
      ]
    );
  });

  it('keeps a failed read as long as a good one, so a node in trouble is not asked more often', async () => {
    const { read, status, pending, advance } = setup();
    const first = status('main', 'http://a');
    const second = status('main', 'http://a');
    pending[0]?.reject(new Error('boom'));
    await assert.rejects(first, /boom/);
    await assert.rejects(second, /boom/);

    advance(STATUS_TTL_MS - 1);
    await assert.rejects(status('main', 'http://a'), /boom/);
    assert.equal(read.mock.callCount(), 1);

    advance(1);
    const retried = status('main', 'http://a');
    assert.equal(read.mock.callCount(), 2);
    pending[1]?.resolve(UP);
    assert.deepEqual(await retried, UP);
  });

  it('turns a reader that throws into a failed read', async () => {
    const status = createStatusCache(() => {
      throw new Error('thrown at once');
    });
    await assert.rejects(status('main', 'http://a'), /thrown at once/);
  });
});

describe('nodeStatusResponse', () => {
  const nodes = { main: 'http://rpc-user:rpc-secret@node-7.internal.example:8329/private' };

  afterEach(() => mock.restoreAll());

  it('answers the status of a configured node', async () => {
    const response = await nodeStatusResponse('main', nodes, async () => UP);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), UP);
  });

  it('answers 404 for a name that is not configured, without reading anything', async () => {
    const read = mock.fn(async () => UP);
    for (const name of ['other', '', '__proto__', 'constructor', 'toString']) {
      const response = await nodeStatusResponse(name, nodes, read);
      assert.equal(response.status, 404, `"${name}"`);
      assert.deepEqual(await response.json(), { error: 'Node not found' });
    }
    assert.equal(read.mock.callCount(), 0);
  });

  it('answers a fixed text for an error and keeps its details in the server log', async () => {
    const logged = mock.method(console, 'error', () => {});
    const failure = new Error(
      'connect ECONNREFUSED 10.0.3.7:8329 while fetching http://rpc-user:rpc-secret@node-7.internal.example:8329/private'
    );
    const response = await nodeStatusResponse('main', nodes, async () => {
      throw failure;
    });

    assert.equal(response.status, 503);
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), { error: 'Node temporarily unavailable' });
    for (const detail of [
      'ECONNREFUSED',
      '10.0.3.7',
      '8329',
      'internal.example',
      'rpc-secret',
      'private',
    ]) {
      assert.ok(!text.includes(detail), `the answer holds "${detail}"`);
    }
    // the operator still gets the whole error
    assert.equal(logged.mock.callCount(), 1);
    assert.deepEqual(logged.mock.calls[0]?.arguments, ['Node main request failed:', failure]);
  });
});
