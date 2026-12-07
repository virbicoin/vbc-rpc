import { nodes } from './data.ts';
import { limitRequest } from './rate-limit.ts';

// Node names only: the RPC URLs are backend addresses and stay on the server.
export async function GET(request: Request) {
  const limited = limitRequest(request);
  if (limited) return limited;

  return Response.json(Object.keys(nodes));
}
