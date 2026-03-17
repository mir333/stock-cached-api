import cron from 'node-cron';
import { logger } from '../lib/logger.js';
import { config } from '../lib/config.js';
import { getAllTickers, getStoredIntervals, updateTickerSyncStatus } from '../db/queries.js';
import { fetchAndStore, rangeToStartDate } from './yahoo-upstream.js';

// ─── Interval → default sync range ─────────────────────

const INTERVAL_RANGE_MAP: Record<string, string> = {
  '1d': '6mo',
  '1wk': '2y',
  '1mo': '5y',
};

// ─── Sync guard ─────────────────────────────────────────

let isSyncing = false;

// ─── Sync scheduler ─────────────────────────────────────

export function startSync(): void {
  if (!config.syncEnabled) {
    logger.info('Background sync disabled (SYNC_ENABLED=false)');
    return;
  }

  logger.info({ cron: config.syncCron }, 'Background sync scheduled');

  cron.schedule(config.syncCron, () => {
    syncAllTickers().catch((err) => {
      logger.error({ error: err.message }, 'Sync job failed');
    });
  });

  // Run an initial sync 10 seconds after startup (let server boot first)
  setTimeout(() => {
    logger.info('Running initial sync after startup');
    syncAllTickers().catch((err) => {
      logger.error({ error: err.message }, 'Initial sync failed');
    });
  }, 10_000);
}

// ─── Sync all tracked tickers ───────────────────────────

async function syncAllTickers(): Promise<void> {
  if (isSyncing) {
    logger.info('Sync already in progress, skipping');
    return;
  }

  isSyncing = true;

  try {
    const tickers = await getAllTickers();

    if (tickers.length === 0) {
      logger.info('No tickers to sync');
      return;
    }

    logger.info({ count: tickers.length }, 'Starting sync for all tickers');

    let processed = 0;
    let failed = 0;

    for (const ticker of tickers) {
      // Skip tickers in error state (they can be retried when requested via the API)
      if (ticker.syncStatus === 'error') {
        logger.debug({ symbol: ticker.symbol }, 'Skipping ticker in error state');
        continue;
      }

      try {
        // Get the intervals we have data for (so we refresh all of them)
        const intervals = await getStoredIntervals(ticker.symbol);

        // If no data stored yet, sync daily at minimum
        if (intervals.length === 0) {
          intervals.push('1d');
        }

        for (const interval of intervals) {
          // Skip intraday intervals — those are always passed through
          if (interval === '1h' || interval.endsWith('m')) continue;

          // Determine how far back to fetch:
          // - If we have recent data, use interval-appropriate range
          // - If never synced, fetch 5 years
          const range = ticker.lastSyncAt
            ? (INTERVAL_RANGE_MAP[interval] || '6mo')
            : '5y';
          const startDate = rangeToStartDate(range);

          logger.debug({ symbol: ticker.symbol, interval, range }, 'Syncing ticker');

          await fetchAndStore(ticker.symbol, interval, startDate);
        }

        processed++;
      } catch (error: any) {
        failed++;
        logger.warn(
          { symbol: ticker.symbol, error: error.message },
          'Failed to sync ticker, continuing with next',
        );

        // Update status but don't stop the loop
        await updateTickerSyncStatus(ticker.symbol, 'error', error.message).catch(() => {});
      }
    }

    logger.info({ processed, failed, total: tickers.length }, 'Sync completed');
  } catch (error: any) {
    logger.error({ error: error.message }, 'Background sync failed');
  } finally {
    isSyncing = false;
  }
}
