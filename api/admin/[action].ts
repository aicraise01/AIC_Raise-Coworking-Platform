import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleAdminRoute } from '../../server/apiHandlers.js';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleAdminRoute(req, res);
}
