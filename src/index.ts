import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger as honoLogger } from 'hono/logger';
import { logger } from './lib/logger.js';
import { config } from './lib/config.js';
import chart from './routes/chart.js';
import { startSync } from './services/sync.js';

const app = new Hono();

// ─── Middleware ──────────────────────────────────────────

app.use('*', cors());
app.use('*', honoLogger());

// ─── Health check ───────────────────────────────────────

app.get('/health', (c) => {
  return c.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── Yahoo Finance v8 chart API (drop-in replacement) ───

app.route('/v8/finance/chart', chart);

// ─── Start background sync ─────────────────────────────

startSync();

// ─── Start server ───────────────────────────────────────

logger.info({ port: config.port }, 'Starting Yahoo Finance API Proxy');

export default {
  port: config.port,
  fetch: app.fetch,
};
