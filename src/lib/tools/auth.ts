/** Shared by middleware, REST routes and the SSE gateway. */
export async function machineAuthorized(request: Request): Promise<boolean> {
  const key = process.env.FACTORY_API_KEY;
  if (!key || key.length < 32 || key.trim() !== key) return false;
  const header = request.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) return false;
  const supplied = header.slice(7);
  // Hash both sides to fixed-length values before a constant-work comparison.
  const digest = (value: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const [a, b] = await Promise.all([digest(supplied), digest(key)]);
  const left = new Uint8Array(a), right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}
export function unauthorized(): Response {
  return Response.json({error: 'Unauthorized'}, {status: 401, headers: {
    'WWW-Authenticate': 'Bearer realm="InstaOnPC Factory"', 'Cache-Control': 'no-store',
  }});
}
