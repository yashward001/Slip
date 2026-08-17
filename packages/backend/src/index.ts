import { relative, resolve } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { assertConfiguration, corsOrigins, env, isProduction } from './env.js';
import { assertSchemaCurrent } from './db/body-profiles.js';
import { errorResponse, notFound } from './lib/errors.js';
import { optionalAuth } from './lib/auth.js';
import {
  authRoute,
  bodyProfileRoute,
  cartRoute,
  fitRoute,
  healthRoute,
  parseSizeChartRoute,
  vtoRoute,
  webhooksRoute,
} from './routes/index.js';

// Fails fast in production if storage is missing; warns loudly in development.
assertConfiguration();
await assertSchemaCurrent();

const app = new Hono();

app.use('*', logger());

app.use(
  '*',
  cors({
    origin: (origin) => {
      // The extension calls from chrome-extension://<id>, which is not known
      // until the unpacked build is loaded. Allow the scheme in development;
      // in production, pin the real id via CORS_ALLOWED_ORIGINS.
      if (!isProduction && origin?.startsWith('chrome-extension://')) return origin;
      return corsOrigins.includes(origin) ? origin : null;
    },
    /**
     * Every method the clients actually use.
     *
     * PUT and PATCH were missing, and a browser answers a failed preflight
     * with "Failed to fetch" and no detail — so adding a try-on photo (PUT)
     * and changing a cart item's size (PATCH) both died in the panel while
     * passing every server-side check, because Node's fetch does not enforce
     * CORS. The gap was invisible to everything except a real browser.
     */
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  }),
);

/**
 * The scan page — one pose implementation, served to both clients.
 *
 * The extension side panel loads this in an iframe and the mobile app loads
 * the identical URL in a WebView, which is what lets MediaPipe run client-side
 * on both without a native module or a second implementation.
 *
 * Served from @slip/scan's build output. Run `pnpm --filter @slip/scan build`
 * (or the root `pnpm build`) before starting the server.
 */
// serveStatic resolves `root` against process.cwd(), which differs depending on
// whether the server was started from the package directory (`pnpm dev`) or the
// repo root (`node packages/backend/dist/index.js`). Anchor it to this module
// instead, so both work.
const publicDir = relative(process.cwd(), resolve(import.meta.dirname, '../public')) || '.';

app.use('/scan/*', serveStatic({ root: publicDir }));
app.use('/scan', serveStatic({ path: `${publicDir}/scan/index.html` }));

/**
 * Attach a user when one is present, but never require it here.
 *
 * The cart mounts `requireAuth` itself. Everything else — try-on, fit, body
 * profile — must work signed out, because the whole core experience is
 * reachable without an account by design.
 */
app.use('/body-profile/*', optionalAuth);
app.use('/body-profile', optionalAuth);
app.use('/vto/*', optionalAuth);
app.use('/vto', optionalAuth);
app.use('/fit', optionalAuth);

app.route('/health', healthRoute);
app.route('/auth', authRoute);
app.route('/body-profile', bodyProfileRoute);
app.route('/vto', vtoRoute);
app.route('/fit', fitRoute);
app.route('/cart', cartRoute);
app.route('/parse-size-chart', parseSizeChartRoute);
app.route('/webhooks', webhooksRoute);

app.notFound((c) => notFound(c, 'not_found', `No route for ${c.req.method} ${c.req.path}`));

app.onError((err, c) => {
  console.error('[error]', err);
  return errorResponse(
    c,
    500,
    'internal_error',
    isProduction ? 'Internal server error' : err.message,
  );
});

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`[slip] backend listening on http://localhost:${info.port} (${env.NODE_ENV})`);
  console.log(`[slip] scan page at ${env.PUBLIC_BASE_URL}/scan`);
});

export { app };
