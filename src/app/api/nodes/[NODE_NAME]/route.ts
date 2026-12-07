import { nodes } from '../data.ts';
import { limitRequest } from '../rate-limit.ts';
import { nodeStatusResponse } from '../status.ts';

// The status of one node: read from the node at most every few seconds (../status.ts), and for
// a client within the rate limit only (../rate-limit.ts).
export async function GET(
  request: Request,
  { params }: { params: Promise<{ NODE_NAME: string }> }
) {
  const limited = limitRequest(request);
  if (limited) return limited;

  const { NODE_NAME: nodeName } = await params;
  return nodeStatusResponse(nodeName, nodes);
}
