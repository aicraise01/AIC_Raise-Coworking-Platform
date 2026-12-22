import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleNotificationsRoute } from '../../server/apiHandlers.js';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleNotificationsRoute(req, res);
}
