import YahooFinance from 'yahoo-finance2';
import { logger } from '../lib/logger.js';
import { config } from '../lib/config.js';
import { upsertTicker, upsertPrices, updateTickerSyncStatus } from '../db/queries.js';
import type { PriceInput } from '../db/queries.js';
import type { YahooChartResponse } from '../lib/yahoo-response.js';

const yahooFinance = new YahooFinance({ suppressNotices: ['ripHistorical'] });

// ─── Serial queue with rate limiting ─────────────────────

let lastRequestAt = 0;
let currentDelayMs = config.upstreamDelayMs;
const MAX_DELAY_MS = 15_000;

async function throttle(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastRequestAt;
  if (elapsed < currentDelayMs) {
    await new Promise((resolve) => setTimeout(resolve, currentDelayMs - elapsed));
  }
  lastRequestAt = Date.now();
}

// ─── Retry with exponential backoff ─────────────────────

const RETRYABLE_ERRORS = ['429', 'Too Many Requests', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'socket hang up', 'fetch failed'];

async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxRetries = 3,
): Promise<T> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error: any) {
      const message = error?.message || String(error);
      const isRetryable = RETRYABLE_ERRORS.some((e) => message.includes(e));

      if (!isRetryable || attempt === maxRetries) {
        throw error;
      }

      // On 429, widen the throttle gap
      if (message.includes('429') || message.includes('Too Many Requests')) {
        currentDelayMs = Math.min(currentDelayMs * 2, MAX_DELAY_MS);
        logger.warn({ currentDelayMs }, 'Rate limited, widening request gap');
      }

      const waitMs = 4_000 * Math.pow(2, attempt);
      logger.warn({ attempt: attempt + 1, maxRetries, waitMs, error: message }, 'Retrying after error');
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  throw new Error('Unreachable');
}

// ─── Range → date helpers ────────────────────────────────

export function rangeToStartDate(range: string): Date {
  const now = new Date();
  switch (range) {
    case '1d':
      return new Date(now.getTime() - 1 * 24 * 60 * 60 * 1000);
    case '5d':
      return new Date(now.getTime() - 5 * 24 * 60 * 60 * 1000);
    case '1mo':
      return new Date(now.getFullYear(), now.getMonth() - 1, now.getDate());
    case '3mo':
      return new Date(now.getFullYear(), now.getMonth() - 3, now.getDate());
    case '6mo':
      return new Date(now.getFullYear(), now.getMonth() - 6, now.getDate());
    case '1y':
      return new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
    case '2y':
      return new Date(now.getFullYear() - 2, now.getMonth(), now.getDate());
    case '5y':
      return new Date(now.getFullYear() - 5, now.getMonth(), now.getDate());
    case '10y':
      return new Date(now.getFullYear() - 10, now.getMonth(), now.getDate());
    case 'max':
      return new Date(1970, 0, 1);
    default:
      return new Date(now.getFullYear(), now.getMonth() - 6, now.getDate());
  }
}

// ─── Raw fetch passthrough (for hourly / uncached) ──────

const YAHOO_BASE = 'https://query1.finance.yahoo.com';
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function fetchRawChart(
  symbol: string,
  params: Record<string, string>,
): Promise<YahooChartResponse> {
  await throttle();

  const qs = new URLSearchParams(params).toString();
  const url = `${YAHOO_BASE}/v8/finance/chart/${encodeURIComponent(symbol)}?${qs}`;

  logger.info({ symbol, params }, 'Passthrough fetch from Yahoo Finance');

  return retryWithBackoff(async () => {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });

    if (res.status === 429) {
      throw new Error('429 Too Many Requests');
    }

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Yahoo HTTP ${res.status}: ${body.slice(0, 200)}`);
    }

    return (await res.json()) as YahooChartResponse;
  });
}

// ─── Fetch from Yahoo and persist ────────────────────────

export interface FetchResult {
  meta: {
    currency: string;
    symbol: string;
    exchangeName: string;
    instrumentType: string;
    regularMarketPrice: number;
    previousClose: number;
  };
  timestamps: number[];
  opens: number[];
  highs: number[];
  lows: number[];
  closes: number[];
  volumes: number[];
  adjcloses: number[];
}

export async function fetchAndStore(
  symbol: string,
  interval: string,
  startDate: Date,
  endDate: Date = new Date(),
): Promise<FetchResult | null> {
  await throttle();

  logger.info({ symbol, interval, startDate: startDate.toISOString(), endDate: endDate.toISOString() }, 'Fetching from Yahoo Finance');

  try {
    await updateTickerSyncStatus(symbol, 'syncing').catch(() => {
      // Ticker might not exist yet, that's OK
    });

    const result = await retryWithBackoff(() =>
      yahooFinance.chart(symbol, {
        period1: startDate,
        period2: endDate,
        interval: interval as any,
      }),
    );

    if (!result || !result.quotes || result.quotes.length === 0) {
      logger.warn({ symbol, interval }, 'No data returned from Yahoo Finance');
      return null;
    }

    // Extract meta
    const meta = {
      currency: result.meta?.currency || 'USD',
      symbol: result.meta?.symbol || symbol,
      exchangeName: result.meta?.exchangeName || '',
      instrumentType: result.meta?.instrumentType || 'EQUITY',
      regularMarketPrice: result.meta?.regularMarketPrice ?? 0,
      previousClose: result.meta?.previousClose ?? 0,
    };

    // Upsert ticker with meta info
    const ticker = await upsertTicker({
      symbol: symbol.toUpperCase(),
      currency: meta.currency,
      exchangeName: meta.exchangeName,
      instrumentType: meta.instrumentType,
      regularMarketPrice: meta.regularMarketPrice,
      previousClose: meta.previousClose,
    });

    // Map quotes to price inputs
    const timestamps: number[] = [];
    const opens: number[] = [];
    const highs: number[] = [];
    const lows: number[] = [];
    const closes: number[] = [];
    const volumes: number[] = [];
    const adjcloses: number[] = [];

    const priceInputs: PriceInput[] = [];

    for (const quote of result.quotes) {
      if (quote.close == null || quote.date == null) continue;

      const ts = Math.floor(quote.date.getTime() / 1000);
      const open = quote.open ?? 0;
      const high = quote.high ?? 0;
      const low = quote.low ?? 0;
      const close = quote.close;
      const volume = quote.volume ?? 0;
      const adjclose = (quote as any).adjclose ?? close;

      timestamps.push(ts);
      opens.push(open);
      highs.push(high);
      lows.push(low);
      closes.push(close);
      volumes.push(volume);
      adjcloses.push(adjclose);

      priceInputs.push({
        symbol: symbol.toUpperCase(),
        interval,
        timestamp: ts,
        open,
        high,
        low,
        close,
        adjClose: adjclose,
        volume: BigInt(volume),
      });
    }

    // Persist to DB
    if (priceInputs.length > 0) {
      await upsertPrices(ticker.id, priceInputs);
    }

    await updateTickerSyncStatus(symbol.toUpperCase(), 'ok');

    logger.info({ symbol, interval, count: priceInputs.length }, 'Stored prices from Yahoo Finance');

    return { meta, timestamps, opens, highs, lows, closes, volumes, adjcloses };
  } catch (error: any) {
    const message = error?.message || String(error);
    logger.error({ symbol, interval, error: message }, 'Failed to fetch from Yahoo Finance');

    await updateTickerSyncStatus(symbol.toUpperCase(), 'error', message).catch(() => {});

    throw error;
  }
}
