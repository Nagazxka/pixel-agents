import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import express, { type Request } from 'express';

type RoomOptions = {
  buildDir: string;
  /** The existing Hub session/role guard. It must throw on denial (401/403). */
  requireAgency: (req: Request) => void | Promise<void>;
  pilotPort?: number;
};

const MAX_FEED_BYTES = 2 * 1024 * 1024;

/** Mount before the Hub's SPA catch-all. Never mount this build as public static files. */
export function createAgentRoomRouter({ buildDir, requireAgency, pilotPort = 18765 }: RoomOptions) {
  if (!isAbsolute(buildDir) || !Number.isInteger(pilotPort) || pilotPort < 1 || pilotPort > 65535) {
    throw new Error('Agent room requires an absolute build directory and a valid pilot port');
  }
  if (typeof requireAgency !== 'function')
    throw new Error('Agent room requires the Hub session guard');
  const root = realpathSync(buildDir);
  const entry = join(root, 'hermes-room.html');
  if (!statSync(entry).isFile() || !statSync(join(root, 'assets')).isDirectory()) {
    throw new Error('Invalid agent room build');
  }
  const pilotUrl = `http://127.0.0.1:${pilotPort}/api/hermes`;
  const router = express.Router({ caseSensitive: true });
  router.use(async (req, res, next) => {
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    await requireAgency(req);
    next();
  });

  router.get('/', (req, res, next) => {
    // Relative assets and ./feed resolve under any Hub mount path with a final slash.
    if (!req.originalUrl.split('?', 1)[0].endsWith('/')) {
      res.redirect(308, `${req.baseUrl}/`);
      return;
    }
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    );
    res.sendFile(
      'hermes-room.html',
      { root, cacheControl: false, lastModified: false },
      (error) => {
        if (error) next(error);
      },
    );
  });

  router.get('/feed', async (_req, res) => {
    try {
      const upstream = await fetch(pilotUrl, {
        redirect: 'error',
        signal: AbortSignal.timeout(3_000),
      });
      if (
        !upstream.ok ||
        !upstream.body ||
        !upstream.headers.get('content-type')?.startsWith('application/json')
      ) {
        await upstream.body?.cancel();
        throw new Error('Invalid pilot response');
      }
      const reader = upstream.body.getReader();
      const chunks: Buffer[] = [];
      let total = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_FEED_BYTES) {
          await reader.cancel();
          throw new Error('Pilot response too large');
        }
        chunks.push(Buffer.from(value));
      }
      // The loopback pilot already constructs the allowlisted UI projection.
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.json(body);
    } catch {
      res.status(503).json({ error: 'agent_room_source_unavailable' });
    }
  });

  for (const dir of ['assets', 'fonts']) {
    router.use(
      `/${dir}`,
      express.static(join(root, dir), {
        cacheControl: false,
        index: false,
        redirect: false,
      }),
    );
  }
  router.use((_req, res) => {
    res.sendStatus(404);
  });
  return router;
}
