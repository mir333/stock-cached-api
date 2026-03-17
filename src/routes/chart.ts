import { Hono } from 'hono';
import { logger } from '../lib/logger.js';
import { getTicker, getPrices, upsertTicker } from '../db/queries.js';
import {
  fetchAndStore,
  fetchRawChart,
  rangeToStartDate,
} from '../services/yahoo-upstream.js';
import {
  buildChartResponse,
  buildErrorResponse,
} from '../lib/yahoo-response.js';

const chart = new Hono();

// ─── Intraday intervals that are always passed through ──

const PASSTHROUGH_INTERVALS = new Set([
  '1m', '2m', '5m', '15m', '30m', '60m', '90m', '1h',
]);

// ─── Default range for initial data load per interval ───

function defaultRangeForInterval(interval: string): string {
  switch (interval) {
    case '1d':
      return '5y';
    case '1wk':
      return '5y';
    case '1mo':
      return '10y';
    default:
      return '5y';
  }
}

// ─── GET /v8/finance/chart/:symbol ──────────────────────

chart.get('/:symbol', async (c) => {
  const symbol = c.req.param('symbol').toUpperCase();
  const interval = (c.req.query('interval') || '1d') as string;
  const range = c.req.query('range') as string | undefined;
  const period1Str = c.req.query('period1') as string | undefined;
  const period2Str = c.req.query('period2') as string | undefined;

  logger.info({ symbol, interval, range, period1: period1Str, period2: period2Str }, 'Chart request');

  try {
    // ── Intraday intervals: always pass through to upstream
    if (PASSTHROUGH_INTERVALS.has(interval)) {
      const params: Record<string, string> = { interval };
      if (range) params.range = range;
      else if (!period1Str) params.range = '1mo'; // default for intraday
      if (period1Str) params.period1 = period1Str;
      if (period2Str) params.period2 = period2Str;

      logger.info({ symbol, interval }, 'Passthrough to upstream (intraday)');
      const upstream = await fetchRawChart(symbol, params);
      return c.json(upstream);
    }

    // ── Daily / Weekly / Monthly: serve from DB with cache

    // 1. Calculate date range
    let startDate: Date;
    let endDate = new Date();

    if (period1Str && period2Str) {
      startDate = new Date(parseInt(period1Str, 10) * 1000);
      endDate = new Date(parseInt(period2Str, 10) * 1000);
    } else if (period1Str) {
      startDate = new Date(parseInt(period1Str, 10) * 1000);
    } else if (range) {
      startDate = rangeToStartDate(range);
    } else {
      startDate = rangeToStartDate('6mo');
    }

    const startTs = Math.floor(startDate.getTime() / 1000);
    const endTs = Math.floor(endDate.getTime() / 1000);

    // 2. Look up ticker
    let ticker = await getTicker(symbol);

    // 3. Try to serve from cache
    if (ticker) {
      const cachedPrices = await getPrices(symbol, interval, startTs, endTs);

      if (cachedPrices.length > 0) {
        logger.debug({ symbol, interval, count: cachedPrices.length }, 'Serving from cache');
        return c.json(buildChartResponse(ticker, cachedPrices));
      }
    }

    // 4. Cache miss — fetch from upstream
    logger.info({ symbol, interval }, 'Cache miss, fetching from upstream');

    if (!ticker) {
      // Auto-register new ticker
      logger.info({ symbol }, 'Auto-registering new ticker');
      ticker = await upsertTicker({ symbol });
    }

    try {
      // For a brand new ticker, fetch a wide default range so future requests are also cached
      const fetchStart = ticker.lastSyncAt
        ? startDate
        : rangeToStartDate(defaultRangeForInterval(interval));
      const fetchEnd = endDate;

      await fetchAndStore(symbol, interval, fetchStart, fetchEnd);

      // Re-fetch ticker to get updated metadata
      ticker = (await getTicker(symbol)) || ticker;

      // Query from DB for the originally requested range
      const prices = await getPrices(symbol, interval, startTs, endTs);
      return c.json(buildChartResponse(ticker, prices));
    } catch (error: any) {
      logger.error({ symbol, interval, error: error.message }, 'Upstream fetch failed');
      return c.json(
        buildErrorResponse('FailedFetch', `Failed to fetch data for ${symbol}: ${error.message}`),
        502,
      );
    }
  } catch (error: any) {
    logger.error({ symbol, interval, error: error?.message }, 'Chart endpoint error');
    return c.json(
      buildErrorResponse('InternalError', error?.message || 'Internal server error'),
      500,
    );
  }
});

export default chart;
