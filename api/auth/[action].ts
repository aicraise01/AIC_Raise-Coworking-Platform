import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAuthRoute } from '../../server/apiHandlers.js';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleAuthRoute(req, res);
}
