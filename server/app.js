import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import dotenv from 'dotenv';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query, isDatabaseConfigured, databaseUrlSource } from './lib/db.js';
import contentRoutes from './routes/content.js';
import bookingRoutes from './routes/bookings.js';
import contactRoutes from './routes/contact.js';
import paymentRoutes from './routes/payments.js';
import adminRoutes from './routes/admin/index.js';
import { paymentConfigSummary } from './lib/doku.js';
import { paymentSchemaStatus } from './lib/paymentSchema.js';
import { bitcoinConfigSummary } from './lib/bitcoin.js';
import { nowpaymentsConfigSummary } from './lib/nowpayments.js';
import { sheetsConfigured } from './lib/sheets.js';
import { buildSitemap } from './lib/sitemap.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '.env') });

const app = express();
const clientDist = path.resolve(here, '../client/dist');

// Keep this identical to the Permissions-Policy value in vercel.json: Express
// serves the API and static build for the single-service deploy, while Vercel
// serves them from the CDN.
const PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=()';

const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.set('trust proxy', 1);
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    // helmet defaults to SAMEORIGIN; the site is never framed, so deny outright
    // and keep this in sync with the X-Frame-Options header in vercel.json.
    frameguard: { action: 'deny' },
    // helmet sends `no-referrer`, which strips referrers from outbound links.
    // Match vercel.json so analytics on partner sites still see the source.
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);
app.use(
  cors({
    // Deny by default. An empty CORS_ORIGIN used to fall back to `true`, which
    // reflected any origin back to the caller. Same-origin requests (the normal
    // single-service deploy) carry no Origin header and are unaffected.
    origin: allowedOrigins.length ? allowedOrigins : false,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-admin-token', 'x-cron-secret'],
    credentials: false,
  })
);
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
// Text compression. Vercel's CDN compresses static files automatically, but the
// single-service deploy serves them through Express, where nothing was
// compressed: the 423 KB JS bundle and 77 KB CSS shipped raw. `compression`
// covers HTML, JS, CSS and JSON, and skips images/fonts that are already
// compressed. The 1 KB threshold leaves tiny responses untouched.
app.use(
  compression({
    threshold: 1024,
    // Never compress the payment callback responses: DOKU's client is happier
    // with plain text and the payloads are tiny.
    filter: (req, res) => {
      if (req.path.startsWith('/api/payments')) return false;
      return compression.filter(req, res);
    },
  })
);
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
  next();
});
// DOKU signs the exact bytes it sends, so keep the raw body around for the
// notification route (server/routes/payments.js). The buffer is small (1mb cap)
// and only read by that one handler.
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);
// Kept for form posts from older integrations and the contact form.
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

app.get('/api/health', async (req, res) => {
  if (!isDatabaseConfigured) {
    return res.status(503).json({
      status: 'error',
      service: 'canyoning-bali-api',
      database: 'not_configured',
      error:
        'DATABASE_URL is not set. Add it in Vercel → Settings → Environment Variables, then redeploy.',
    });
  }

  try {
    const { rows } = await query('select now() as time');
    // Schema drift is invisible from the outside: every gateway payment fails
    // with a 500 while the rest of the site looks healthy. Report it here.
    const paymentSchema = await paymentSchemaStatus();
    res.json({
      status: 'ok',
      service: 'canyoning-bali-api',
      database: 'connected',
      source: databaseUrlSource,
      timestamp: rows[0].time,
      // Non-secret diagnostic: shows whether DOKU env vars reached this
      // deployment, without exposing the client id or secret key.
      payments: { ...paymentConfigSummary(), schema: paymentSchema },
      bitcoin: bitcoinConfigSummary(),
      // Bitcoin is settled by NOWPayments: report whether its keys reached this
      // deployment, again without exposing the values.
      nowpayments: nowpaymentsConfigSummary(),
      // Same idea for the optional integrations: tells us whether the env
      // vars arrived without revealing the secret values.
      integrations: {
        emailConfigured: Boolean(process.env.RESEND_API_KEY),
        whatsappConfigured: Boolean(process.env.FONNTE_TOKEN),
        cronSecretSet: Boolean(process.env.CRON_SECRET),
        sheetConfigured: sheetsConfigured(),
      },
    });
  } catch (error) {
    console.error('Health check failed:', error);
    res.status(503).json({
      status: 'error',
      service: 'canyoning-bali-api',
      database: 'unavailable',
      error: 'Database connection failed.',
    });
  }
});

app.use('/api/admin', adminRoutes);
app.use('/api', contentRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/payments', paymentRoutes);

// The sitemap is generated from the live data so a newly published tour or
// article appears without a redeploy. It must be registered before the SPA
// catch-all below, which would otherwise answer it with HTML.
app.get('/sitemap.xml', async (req, res, next) => {
  try {
    const xml = await buildSitemap(req);
    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    res.send(xml);
  } catch (error) {
    next(error);
  }
});

// Serve the built React app when it exists (single-service VPS/Render deploy).
// On Vercel the static build is served by the CDN instead.
if (!process.env.VERCEL && existsSync(clientDist)) {
  // Vite output is split into two kinds of files:
  //   /assets/index-<hash>.js   content-hashed, safe to cache forever
  //   /assets/tours/egar-800.webp   stable names, must revalidate
  // Caching the second group as immutable (the old `maxAge: '1h'` applied to
  // both) meant a replaced photo never reached returning visitors.
  app.use(
    '/assets',
    express.static(path.join(clientDist, 'assets'), {
      index: false,
      setHeaders(res, filePath) {
        const hashed = /-[\w-]{8,}\.(?:js|css|woff2?)$/.test(filePath);
        res.setHeader(
          'Cache-Control',
          hashed ? 'public, max-age=31536000, immutable' : 'public, max-age=86400'
        );
      },
    })
  );
  app.use(express.static(clientDist, { maxAge: '1h', index: false }));
  app.get(/^(?!\/api).*/, (req, res) => {
    // The HTML shell must always be revalidated so new asset hashes are picked
    // up immediately after a deploy.
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const isConfigError = /DATABASE_URL is not configured/.test(err.message || '');
  const status = err.status || (isConfigError ? 503 : 500);
  if (status >= 500) console.error(err);

  // Client errors carry a deliberate, safe message (validation, 404, 429…).
  // Unexpected 5xx errors can embed driver/schema detail, e.g.
  // `date/time field value out of range: "2026-02-30"` or a SQL fragment, so
  // they are replaced with a generic message and only logged server-side.
  // Errors built with httpError() are deliberate, so their message is kept.
  const message =
    status >= 500 && !isConfigError && !err.expose
      ? 'Internal server error'
      : err.message || 'Internal server error';

  res.status(status).json({
    error: message,
    // A stable tag the client can branch on (e.g. CHANNEL_INACTIVE) without
    // parsing the message text.
    ...(err.code ? { code: err.code } : {}),
    // Deliberate errors built with httpError() carry safe details even when the
    // status is 5xx, which is how a disabled payment channel reaches the guest.
    ...((status < 500 || err.expose) && err.details ? { details: err.details } : {}),
  });
});

export default app;