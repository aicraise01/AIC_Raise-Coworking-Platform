import type { IncomingMessage, ServerResponse } from 'node:http';
import { testSupabaseConnectivity } from '../../server/supabaseClient.js';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
    return;
  }

  const report = await testSupabaseConnectivity();
  res.statusCode = report.configured && !report.connected ? 503 : 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(report));
}
