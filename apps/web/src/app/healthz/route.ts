/** Liveness for the Docker healthcheck. It does not call the api: the api has its own probes. */
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ status: 'ok' });
}
