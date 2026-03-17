export const config = {
  port: parseInt(process.env.PORT || '3007', 10),
  databaseUrl: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5433/stock_cache',
  syncEnabled: process.env.SYNC_ENABLED !== 'false',
  syncCron: process.env.SYNC_CRON || '*/30 * * * *',
  upstreamDelayMs: parseInt(process.env.UPSTREAM_DELAY_MS || '2000', 10),
  logLevel: process.env.LOG_LEVEL || 'info',
} as const;
