import './server/loadEnv.js';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  handleAdminRoute,
  handleAuthRoute,
  handleBookingsRoute,
  handleNotificationsRoute,
} from './server/apiHandlers.js';
import {
  CONTROLLED_STARTUP_ACCESS_ENABLED,
  isAuthorizedStartupEmail,
} from './server/authorizedStartups.js';
import { verifySessionToken } from './server/securityCore.js';
import { isSupabaseConfigured, testSupabaseConnectivity } from './server/supabaseClient.js';
import { supabaseDbService } from './server/supabaseDbService.js';

interface ChatTurn {
  role: 'user' | 'model';
  text: string;
}

interface SentriContextPayload {
  currentRoute?: string;
  role?: 'guest' | 'tenant' | 'admin';
  userName?: string;
  organization?: string;
  environment?: string;
  todayIST?: string;
  facilitiesSummary?: string;
  bookingsSummary?: string;
}

interface SentriChatRequestBody {
  messages?: ChatTurn[];
  context?: SentriContextPayload;
}

const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
const SENTRI_RATE_WINDOW_MS = 60_000;
const SENTRI_MAX_REQ_PER_WINDOW = 20;
const sentriRateBuckets = new Map<string, number[]>();

function checkSentriRateLimit(key: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - SENTRI_RATE_WINDOW_MS;
  const recent = (sentriRateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= SENTRI_MAX_REQ_PER_WINDOW) {
    const oldest = recent[0] ?? now;
    sentriRateBuckets.set(key, recent);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + SENTRI_RATE_WINDOW_MS - now) / 1000)),
    };
  }
  recent.push(now);
  sentriRateBuckets.set(key, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

function resolveGeminiApiKey(): string {
  const candidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.GOOGLE_GENERATIVE_AI_API_KEY,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = raw.trim().replace(/^['"]|['"]$/g, '').trim();
    if (cleaned && cleaned !== 'MY_GEMINI_API_KEY') {
      return cleaned;
    }
  }
  return '';
}

function buildSystemInstruction(context?: SentriContextPayload): string {
  const todayIST = context?.todayIST ?? new Date().toISOString().slice(0, 10);
  const roleLabel =
    context?.role === 'admin'
      ? `AIC RAISE Administrator (${context.userName ?? 'Admin'})`
      : context?.role === 'tenant'
        ? `Startup / Tenant member (${context.userName ?? 'Member'}, ${context.organization ?? 'AIC RAISE Tenant'})`
        : 'Campus Visitor (not signed in yet)';

  return [
    'You are Sentri, the friendly and practical AI assistant for the AIC RAISE Campus Facility Booking portal (Rathinam Campus, Coimbatore).',
    'Speak naturally in clear, everyday, human language—helpful, warm, and concise without robotic jargon.',
    `Current date (IST): ${todayIST}.`,
    `Active user: ${roleLabel}.`,
    context?.currentRoute ? `Current page: ${context.currentRoute}.` : '',
    '',
    'Your role & boundaries:',
    '- Answer questions about AIC RAISE campus spaces (Conference Hall, Chill Out, Learning Loft), seating capacities, amenities, operating hours (09:00–18:00 IST), booking rules (30-minute or 60-minute blocks, up to 8 hours per booking, zero double-booking), and QR confirmation tickets.',
    '- Base any availability, facility, or reservation facts strictly on the live workspace snapshot provided below. Never invent bookings, room slots, or hidden details.',
    '- If the user is a visitor and asks to make or view a booking, politely guide them to sign in on the front page.',
    '- If the user is signed in and wants to book or view availability, point them cleanly to Availability (/availability), New Booking (/bookings/new), or My Bookings (/my-bookings).',
    '- Respect confidentiality: never fabricate or disclose other startups’ private bookings, internal Google Drive folder IDs, or credentials.',
    '- Keep replies brief and easy to scan (short paragraphs or crisp bullet points when listing slots/rooms).',
    '',
    context?.facilitiesSummary
      ? `Live Campus Spaces & Today's Availability:\n${context.facilitiesSummary}`
      : '',
    context?.bookingsSummary ? `\nRelevant Bookings Snapshot:\n${context.bookingsSummary}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function formatGeminiErrorMessage(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const upper = raw.toUpperCase();

  if (
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID') ||
    upper.includes('UNAUTHENTICATED') ||
    upper.includes('401') ||
    upper.includes('400')
  ) {
    return {
      status: 400,
      message:
        'The server GEMINI_API_KEY could not be verified. Check the key value in Settings > Secrets (or Vercel Environment Variables) and retry.',
    };
  }
  if (upper.includes('PERMISSION_DENIED') || upper.includes('403')) {
    return {
      status: 403,
      message:
        'Permission denied by the Gemini API. Verify that your GEMINI_API_KEY is active and allowed to access the Gemini API.',
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429') || upper.includes('QUOTA')) {
    return {
      status: 429,
      message:
        'Sentri AI reached its Gemini API rate or quota limit right now. Please wait a moment and try again.',
    };
  }
  if (upper.includes('NOT_FOUND') || upper.includes('404')) {
    return {
      status: 404,
      message: 'The configured Gemini model could not be reached. Please try again shortly.',
    };
  }

  return {
    status: 502,
    message: 'Unable to reach Sentri AI right now. Please try again.',
  };
}

async function startServer() {
  if (isSupabaseConfigured()) {
    void supabaseDbService.syncAuthorizedStartupsInSupabase('DEPLOYMENT').catch((err) => {
      console.error(
        'Authorized startup sync on boot failed:',
        err instanceof Error ? err.message : String(err)
      );
    });
  }

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/sentri/status', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      model: GEMINI_MODEL,
      configured: Boolean(resolveGeminiApiKey()),
      serverTime: new Date().toISOString(),
    });
  });

  app.get('/api/db/health', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const report = await testSupabaseConnectivity();
    res.status(report.configured && !report.connected ? 503 : 200).json(report);
  });

  app.all('/api/auth/:action', async (req: Request, res: Response) => {
    try {
      await handleAuthRoute(req, res);
    } catch (err) {
      console.error('Unhandled auth route error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Authentication server error.',
        });
      }
    }
  });

  app.all('/api/admin/:action', async (req: Request, res: Response) => {
    try {
      await handleAdminRoute(req, res);
    } catch (err) {
      console.error('Unhandled admin route error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Administrator server error.',
        });
      }
    }
  });

  app.all('/api/notifications/:action', async (req: Request, res: Response) => {
    try {
      await handleNotificationsRoute(req, res);
    } catch (err) {
      console.error('Unhandled notifications route error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Notifications server error.',
        });
      }
    }
  });

  app.all('/api/bookings/:action', async (req: Request, res: Response) => {
    try {
      await handleBookingsRoute(req, res);
    } catch (err) {
      console.error('Unhandled bookings route error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Bookings server error.',
        });
      }
    }
  });

  app.post('/api/sentri/chat', async (req: Request, res: Response) => {
    const claims = verifySessionToken(req.headers.authorization);
    if (!claims) {
      res.status(401).json({
        error: 'Sign in with a valid tenant or administrator account to use Sentri AI.',
      });
      return;
    }
    if (claims.role === 'tenant' && CONTROLLED_STARTUP_ACCESS_ENABLED && !isAuthorizedStartupEmail(claims.email)) {
      res.status(403).json({
        error: 'Access restricted to authorized AIC RAISE startup accounts.',
      });
      return;
    }
    if (claims.mustChangePassword === true) {
      res.status(403).json({
        error: 'Update your temporary password before using Sentri AI.',
      });
      return;
    }

    const rateKey = `${claims.userId}:${req.ip || 'unknown'}`;
    const rate = checkSentriRateLimit(rateKey);
    if (!rate.allowed) {
      res.status(429).json({
        error: `Sentri AI rate limit reached. Please wait ${rate.retryAfterSeconds} seconds and try again.`,
      });
      return;
    }

    const apiKey = resolveGeminiApiKey();
    if (!apiKey) {
      res.status(503).json({
        error:
          'Sentri AI is not connected yet. Add GEMINI_API_KEY in Settings > Secrets (or Vercel Environment Variables) and redeploy.',
      });
      return;
    }

    const body = (req.body ?? {}) as SentriChatRequestBody;
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const sanitizedMessages: ChatTurn[] = rawMessages
      .filter(
        (m): m is ChatTurn =>
          Boolean(m) &&
          (m.role === 'user' || m.role === 'model') &&
          typeof m.text === 'string' &&
          m.text.trim().length > 0
      )
      .slice(-20)
      .map((m) => ({
        role: m.role,
        text: m.text.trim().slice(0, 4000),
      }));

    if (sanitizedMessages.length === 0 || sanitizedMessages[sanitizedMessages.length - 1].role !== 'user') {
      res.status(400).json({ error: 'Please enter a message for Sentri AI.' });
      return;
    }

    // Ensure valid alternating history starting with a user turn
    const firstUserIdx = sanitizedMessages.findIndex((m) => m.role === 'user');
    const normalizedTurns = sanitizedMessages.slice(firstUserIdx);

    const contents = normalizedTurns.map((turn) => ({
      role: turn.role,
      parts: [{ text: turn.text }],
    }));

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction = buildSystemInstruction(body.context);

    try {
      const stream = await ai.models.generateContentStream({
        model: GEMINI_MODEL,
        contents,
        config: {
          systemInstruction,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      });

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      for await (const chunk of stream) {
        const delta = chunk.text ?? '';
        if (delta) {
          res.write(`data: ${JSON.stringify({ delta })}\n\n`);
        }
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const formatted = formatGeminiErrorMessage(err);
      if (!res.headersSent) {
        res.status(formatted.status).json({ error: formatted.message });
      } else {
        res.write(`data: ${JSON.stringify({ error: formatted.message })}\n\n`);
        res.end();
      }
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`AIC RAISE server listening on http://localhost:${port} (bound to 0.0.0.0:${port})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
