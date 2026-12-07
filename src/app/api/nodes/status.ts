/**
 * The status of one node (GET /api/nodes/:name): four JSON-RPC questions to the node, kept in
 * memory for a few seconds.
 *
 * One status costs the node up to twelve requests (four questions, each tried up to three
 * times). The cache keeps that at one read per node at a time, and one every STATUS_TTL_MS,
 * however many clients ask.
 */

export interface NodeStatus {
  clientVersion: string | null;
  blockHeight: number | null;
  peers: number | null;
  isServerRunning: boolean;
}

export type StatusReader = (nodeName: string, nodeUrl: string) => Promise<NodeStatus>;

/** How long a node's status is answered from memory before the node is asked again. */
export const STATUS_TTL_MS = 5_000;

export interface ReadOptions {
  /** Tries after the first one for each question. */
  retries?: number;
  /** Time one try may take. */
  timeoutMs?: number;
  /** Wait before the second try; the later ones wait a multiple of it. */
  backoffMs?: number;
}

interface RpcReply {
  result?: unknown;
  error?: unknown;
}

const QUESTIONS = ['web3_clientVersion', 'eth_blockNumber', 'net_peerCount', 'net_listening'];

async function fetchWithTimeout(url: string, options: RequestInit, timeout: number) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

async function fetchRpcWithRetry(
  url: string,
  payload: { jsonrpc: string; id: number; method: string; params: unknown[] },
  { retries = 2, timeoutMs = 5000, backoffMs = 1000 }: ReadOptions
): Promise<RpcReply | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        timeoutMs
      );

      if (!res.ok) {
        throw new Error(`RPC request failed with status ${res.status}`);
      }

      return (await res.json()) as RpcReply | null;
    } catch (error) {
      if (attempt >= retries) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, backoffMs * (attempt + 1)));
    }
  }
}

/** A JSON-RPC quantity ("0x1a") as a number; null when the node gave none. */
function quantity(reply: RpcReply | null): number | null {
  if (typeof reply?.result !== 'string' || !reply.result) return null;
  const value = parseInt(reply.result, 16);
  return Number.isNaN(value) ? null : value;
}

/** Asks the node. A question it did not answer gives null, not 0 or 'Unknown' (the page shows "—"). */
export async function readNodeStatus(
  nodeName: string,
  nodeUrl: string,
  options: ReadOptions = {}
): Promise<NodeStatus> {
  const [version, blockNumber, peerCount, listening] = await Promise.all(
    QUESTIONS.map(async (method, index) => {
      try {
        return await fetchRpcWithRetry(
          nodeUrl,
          { jsonrpc: '2.0', method, params: [], id: index + 1 },
          options
        );
      } catch (error) {
        // the error can name the node's address: it goes to the server log only
        console.error(`RPC request ${index + 1} failed for node ${nodeName}:`, error);
        return null;
      }
    })
  );

  const clientVersion =
    typeof version?.result === 'string' && version.result ? version.result : null;

  // net_listening tells whether the node serves; a node without that method is running when it
  // answered its block number
  const listeningAnswered = Boolean(listening) && !listening?.error;
  const blockNumberAnswered =
    Boolean(blockNumber) && blockNumber?.result !== undefined && !blockNumber?.error;
  const isServerRunning = listeningAnswered ? listening?.result === true : blockNumberAnswered;

  return {
    clientVersion,
    blockHeight: quantity(blockNumber ?? null),
    peers: quantity(peerCount ?? null),
    isServerRunning,
  };
}

interface Entry {
  status: Promise<NodeStatus>;
  /** When the read finished; null while it is under way. */
  settledAt: number | null;
}

/**
 * Wraps `read` so that a node is read once at a time, and its answer reused until
 * STATUS_TTL_MS after it arrived. A read that failed is kept as long as one that worked: a node
 * that is down is not asked more often than one that is up.
 */
export function createStatusCache(read: StatusReader, now: () => number = () => Date.now()) {
  const entries = new Map<string, Entry>();

  const get: StatusReader = (nodeName, nodeUrl) => {
    const entry = entries.get(nodeName);
    if (entry && (entry.settledAt === null || now() - entry.settledAt < STATUS_TTL_MS)) {
      return entry.status;
    }
    const fresh: Entry = { status: (async () => read(nodeName, nodeUrl))(), settledAt: null };
    const settled = () => {
      fresh.settledAt = now();
    };
    fresh.status.then(settled, settled);
    entries.set(nodeName, fresh);
    return fresh.status;
  };

  return Object.assign(get, { clear: () => entries.clear() });
}

/** The status of a configured node, from memory when it was read in the last few seconds. */
export const getNodeStatus = createStatusCache((nodeName, nodeUrl) =>
  readNodeStatus(nodeName, nodeUrl)
);

/**
 * The answer of GET /api/nodes/:name for a node of `nodes` (its name → its RPC URL).
 *
 * An error is answered with a fixed text. Its message can hold the node's host name, its URL or
 * a connection error, which are for the server log and not for the client.
 */
export async function nodeStatusResponse(
  nodeName: string,
  nodes: Record<string, string>,
  status: StatusReader = getNodeStatus
): Promise<Response> {
  const nodeUrl = Object.hasOwn(nodes, nodeName) ? nodes[nodeName] : undefined;

  if (!nodeUrl) {
    return Response.json({ error: 'Node not found' }, { status: 404 });
  }

  try {
    return Response.json(await status(nodeName, nodeUrl));
  } catch (error) {
    console.error(`Node ${nodeName} request failed:`, error);
    return Response.json({ error: 'Node temporarily unavailable' }, { status: 503 });
  }
}
