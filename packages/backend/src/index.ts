import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { corsOrigins, env, isProduction } from './env.js';
import { errorResponse, notFound } from './lib/errors.js';
import { cartRoute, fitRoute, healthRoute, parseSizeChartRoute, vtoRoute } from './routes/index.js';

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
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  }),
);

app.route('/health', healthRoute);
app.route('/vto', vtoRoute);
app.route('/fit', fitRoute);
app.route('/cart', cartRoute);
app.route('/parse-size-chart', parseSizeChartRoute);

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
});

export { app };
