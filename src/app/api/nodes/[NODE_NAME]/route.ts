import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { nodes } from '../data';

const fetchWithTimeout = async (url: string, options: RequestInit, timeout: number) => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    clearTimeout(id);
    return response;
  } catch (error) {
    clearTimeout(id);
    throw error;
  }
};

const fetchRpcWithRetry = async (
  url: string,
  payload: { jsonrpc: string; id: number; method: string; params?: unknown[] },
  maxRetries: number = 2,
  timeout: number = 5000
) => {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        timeout
      );

      if (!res.ok) {
        throw new Error(`RPC request failed with status ${res.status}`);
      }

      return await res.json();
    } catch (error) {
      if (attempt === maxRetries) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
    }
  }
};

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ NODE_NAME: string }> }
) {
  const { NODE_NAME: nodeName } = await params;
  const nodeUrl = Object.hasOwn(nodes, nodeName) ? nodes[nodeName] : undefined;

  if (!nodeUrl) {
    return NextResponse.json({ error: 'Node not found' }, { status: 404 });
  }

  const rpcPayloads = [
    { jsonrpc: '2.0', method: 'web3_clientVersion', params: [], id: 1 },
    { jsonrpc: '2.0', method: 'eth_blockNumber', params: [], id: 2 },
    { jsonrpc: '2.0', method: 'net_peerCount', params: [], id: 3 },
    { jsonrpc: '2.0', method: 'net_listening', params: [], id: 4 },
  ];

  try {
    const responses = await Promise.allSettled(
      rpcPayloads.map(async (payload, index) => {
        try {
          return await fetchRpcWithRetry(nodeUrl, payload, 2, 5000);
        } catch (error) {
          console.error(`RPC request ${index + 1} failed for node ${nodeName}:`, error);
          return null;
        }
      })
    );

    // A question the node did not answer is null, not 0 or 'Unknown' (the page shows "—")
    const clientVersion =
      responses[0]?.status === 'fulfilled' && responses[0].value?.result
        ? responses[0].value.result
        : null;

    const blockHeight =
      responses[1]?.status === 'fulfilled' && responses[1].value?.result
        ? parseInt(responses[1].value.result, 16)
        : null;

    const peers =
      responses[2]?.status === 'fulfilled' && responses[2].value?.result
        ? parseInt(responses[2].value.result, 16)
        : null;

    const netListeningResponse = responses[3]?.status === 'fulfilled' ? responses[3].value : null;
    const netListeningAvailable = netListeningResponse && !netListeningResponse.error;
    const netListening = netListeningAvailable && netListeningResponse.result === true;

    const blockNumberSuccess =
      responses[1]?.status === 'fulfilled' &&
      responses[1].value?.result !== undefined &&
      !responses[1].value?.error;

    const isServerRunning = netListeningAvailable ? netListening : blockNumberSuccess;

    return NextResponse.json({
      clientVersion,
      blockHeight,
      peers,
      isServerRunning,
    });
  } catch (error) {
    console.error(`Node ${nodeName} request failed:`, error);
    return NextResponse.json(
      {
        error: 'Node temporarily unavailable',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 503 }
    );
  }
}
