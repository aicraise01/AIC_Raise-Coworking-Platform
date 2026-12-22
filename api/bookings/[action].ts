import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleBookingsRoute } from '../../server/apiHandlers.js';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleBookingsRoute(req, res);
}
