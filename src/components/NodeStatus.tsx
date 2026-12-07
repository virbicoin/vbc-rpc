'use client';

import { useState, useEffect } from 'react';

interface Node {
  id: number;
  name: string;
}

interface NodeStatusData {
  lastChecked: string;
  blockHeight: number | null;
  peers: number | null;
  /** null: not known, because this page could not ask (rate limited or the service failed) */
  isServerRunning: boolean | null;
  clientVersion: string | null;
}

const CACHE_DURATION = 5 * 60 * 1000;

export function NodeStatus() {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [statusData, setStatusData] = useState<Record<number, NodeStatusData>>({});
  const [loading, setLoading] = useState(true);
  const [listFailed, setListFailed] = useState(false);

  const locale = typeof window !== 'undefined' ? navigator.language : 'en-US';
  const timeZone =
    typeof window !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';

  useEffect(() => {
    const fetchNodes = async () => {
      try {
        const cachedNodes = localStorage.getItem('nodes');
        const cachedNodesTimestamp = localStorage.getItem('nodesTimestamp');

        let list: Node[] | null = null;
        if (cachedNodes && cachedNodesTimestamp) {
          const timestamp = parseInt(cachedNodesTimestamp);
          if (Date.now() - timestamp < CACHE_DURATION) {
            list = JSON.parse(cachedNodes);
          }
        }

        if (!list) {
          const res = await fetch('/api/nodes');
          if (!res.ok) throw new Error(`Failed to fetch nodes: ${res.status}`);
          const names: string[] = await res.json();
          list = names.map((name, index) => ({
            id: index + 1,
            name,
          }));

          localStorage.setItem('nodes', JSON.stringify(list));
          localStorage.setItem('nodesTimestamp', Date.now().toString());
        }

        setNodes(list);
        // with no node there is no status to wait for
        if (list.length === 0) setLoading(false);
      } catch (error) {
        // e.g. 429 for too many requests: say so instead of loading for ever
        console.error('Error fetching nodes:', error);
        setListFailed(true);
        setLoading(false);
      }
    };

    fetchNodes();
  }, []);

  useEffect(() => {
    const fetchAllNodes = async () => {
      if (nodes.length === 0) return;
      setLoading(true);

      const cachedStatus = localStorage.getItem('nodeStatus');
      const cachedStatusTimestamp = localStorage.getItem('nodeStatusTimestamp');

      if (cachedStatus && cachedStatusTimestamp) {
        const timestamp = parseInt(cachedStatusTimestamp);
        if (Date.now() - timestamp < CACHE_DURATION) {
          setStatusData(JSON.parse(cachedStatus));
          setLoading(false);
          return;
        }
      }

      const updatedStatusData: Record<number, NodeStatusData> = {};

      const fetchPromises = nodes.map(async (node) => {
        try {
          const encodedNodeName = encodeURIComponent(node.name);
          const res = await fetch(`/api/nodes/${encodedNodeName}`);

          // A node that does not answer is reported with 200 and isServerRunning false. Any other
          // status (429 too many requests, a 5xx of this service) says nothing about the node.
          if (!res.ok) {
            throw new Error(`Could not ask for node ${node.name}: ${res.status}`);
          }

          const data = await res.json();

          if (data.error) {
            throw new Error(data.error);
          }

          const formattedVersion = data.clientVersion
            ? data.clientVersion.split('/').slice(0, 2).join('/')
            : null;
          const now = new Date();
          const lastChecked = new Intl.DateTimeFormat(locale, {
            dateStyle: 'short',
            timeStyle: 'long',
            timeZone,
          }).format(now);
          updatedStatusData[node.id] = {
            lastChecked,
            blockHeight: typeof data.blockHeight === 'number' ? data.blockHeight : null,
            peers: typeof data.peers === 'number' ? data.peers : null,
            isServerRunning: data.isServerRunning === true,
            clientVersion: formattedVersion,
          };
        } catch (error) {
          console.error(`Error fetching data for node ${node.name}:`, error);
          const now = new Date();
          const lastChecked = new Intl.DateTimeFormat(locale, {
            dateStyle: 'short',
            timeStyle: 'long',
            timeZone,
          }).format(now);
          updatedStatusData[node.id] = {
            lastChecked,
            // not asked: shown as Unknown, not Offline
            blockHeight: null,
            peers: null,
            isServerRunning: null,
            clientVersion: null,
          };
        }
      });

      await Promise.allSettled(fetchPromises);

      // Keep only a complete answer: a node that could not be asked is asked again at the next
      // visit, not shown as Unknown for the next five minutes.
      const allAnswered = nodes.every(
        (node) => typeof updatedStatusData[node.id]?.isServerRunning === 'boolean'
      );
      if (allAnswered) {
        localStorage.setItem('nodeStatus', JSON.stringify(updatedStatusData));
        localStorage.setItem('nodeStatusTimestamp', Date.now().toString());
      }

      setStatusData(updatedStatusData);
      setLoading(false);
    };

    fetchAllNodes();
  }, [nodes, locale, timeZone]);

  if (loading) {
    return (
      <div className="glass-card animate-fade-in p-6">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-purple-600">
            <svg
              className="h-4 w-4 text-white"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
                d="M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2m-2-4h.01M17 16h.01"
              />
            </svg>
          </div>
          <h2 className="text-primary text-xl font-bold">Node Status</h2>
        </div>
        <div className="flex flex-col items-center justify-center space-y-4 py-12">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-blue-500 border-t-transparent"></div>
          <div className="text-muted animate-pulse text-lg font-medium">Loading Node Status...</div>
        </div>
      </div>
    );
  }

  return (
    <div className="glass-card animate-fade-in p-6">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-purple-600">
          <svg className="h-4 w-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2"
              d="M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2m-2-4h.01M17 16h.01"
            />
          </svg>
        </div>
        <h2 className="text-primary text-xl font-bold">Node Status</h2>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>Server</th>
              <th>Status</th>
              <th>Block Height</th>
              <th>Peers</th>
              <th>Version</th>
              <th>Last Checked</th>
            </tr>
          </thead>
          <tbody>
            {nodes && nodes.length > 0 ? (
              nodes.map((node) => (
                <tr key={node.id}>
                  <td>
                    <span className="inline-flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-gradient-to-r from-blue-500 to-purple-500"></span>
                      <span className="text-primary font-mono font-medium">{node.name}</span>
                    </span>
                  </td>
                  <td>
                    {statusData[node.id]?.isServerRunning === true ? (
                      <span className="status-online inline-flex items-center rounded-full px-3 py-1 text-xs font-medium">
                        <span className="mr-1.5 h-1.5 w-1.5 animate-pulse rounded-full bg-green-400"></span>
                        Online
                      </span>
                    ) : statusData[node.id]?.isServerRunning === false ? (
                      <span className="status-offline inline-flex items-center rounded-full px-3 py-1 text-xs font-medium">
                        <span className="mr-1.5 h-1.5 w-1.5 rounded-full bg-red-400"></span>
                        Offline
                      </span>
                    ) : (
                      <span
                        className="status-loading inline-flex items-center rounded-full px-3 py-1 text-xs font-medium"
                        title="Not checked: too many requests or the status service is busy. Reload the page in a minute."
                      >
                        Unknown
                      </span>
                    )}
                  </td>
                  <td className="text-secondary font-mono">
                    {statusData[node.id]?.blockHeight?.toLocaleString() ?? '—'}
                  </td>
                  <td className="text-secondary font-mono">{statusData[node.id]?.peers ?? '—'}</td>
                  <td className="text-secondary font-mono whitespace-nowrap">
                    {statusData[node.id]?.clientVersion ?? '—'}
                  </td>
                  <td className="text-muted text-sm whitespace-nowrap">
                    {statusData[node.id]?.lastChecked ?? '—'}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={6} className="text-muted py-8 text-center">
                  {listFailed
                    ? 'Could not load the node list. Reload the page in a minute.'
                    : 'No nodes available'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
