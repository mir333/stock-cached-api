import { prisma } from './prisma.js';
import type { Ticker, Price } from '@prisma/client';

// ─── Ticker ──────────────────────────────────────────────

export async function upsertTicker(data: {
  symbol: string;
  currency?: string;
  exchangeName?: string;
  instrumentType?: string;
  regularMarketPrice?: number;
  previousClose?: number;
}): Promise<Ticker> {
  return prisma.ticker.upsert({
    where: { symbol: data.symbol },
    update: {
      ...(data.currency && { currency: data.currency }),
      ...(data.exchangeName && { exchangeName: data.exchangeName }),
      ...(data.instrumentType && { instrumentType: data.instrumentType }),
      ...(data.regularMarketPrice !== undefined && { regularMarketPrice: data.regularMarketPrice }),
      ...(data.previousClose !== undefined && { previousClose: data.previousClose }),
    },
    create: {
      symbol: data.symbol,
      currency: data.currency || 'USD',
      exchangeName: data.exchangeName || '',
      instrumentType: data.instrumentType || 'EQUITY',
      regularMarketPrice: data.regularMarketPrice ?? null,
      previousClose: data.previousClose ?? null,
    },
  });
}

export async function updateTickerSyncStatus(
  symbol: string,
  status: string,
  error?: string | null,
): Promise<void> {
  await prisma.ticker.update({
    where: { symbol },
    data: {
      syncStatus: status,
      syncError: error ?? null,
      ...(status === 'ok' ? { lastSyncAt: new Date() } : {}),
    },
  });
}

export async function getTicker(symbol: string): Promise<Ticker | null> {
  return prisma.ticker.findUnique({ where: { symbol } });
}

export async function getAllTickers(): Promise<Ticker[]> {
  return prisma.ticker.findMany();
}

// ─── Prices ──────────────────────────────────────────────

export interface PriceInput {
  symbol: string;
  interval: string;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  adjClose: number;
  volume: bigint;
}

export async function upsertPrices(
  tickerId: number,
  prices: PriceInput[],
): Promise<number> {
  if (prices.length === 0) return 0;

  // Batch upsert in chunks to avoid exceeding parameter limits
  const CHUNK_SIZE = 500;
  let totalInserted = 0;

  for (let i = 0; i < prices.length; i += CHUNK_SIZE) {
    const chunk = prices.slice(i, i + CHUNK_SIZE);

    // Build parameterized placeholders: ($1, $2, ..., $11), ($12, ..., $22), ...
    const placeholders: string[] = [];
    const params: (string | number | bigint)[] = [];
    let paramIdx = 1;

    for (const p of chunk) {
      placeholders.push(
        `($${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, NOW())`,
      );
      params.push(
        tickerId,
        p.symbol,
        p.interval,
        p.timestamp,
        p.open,
        p.high,
        p.low,
        p.close,
        p.adjClose,
        Number(p.volume),
      );
    }

    const sql = `
      INSERT INTO prices ("tickerId", symbol, interval, timestamp, open, high, low, close, "adjClose", volume, "createdAt")
      VALUES ${placeholders.join(',\n')}
      ON CONFLICT (symbol, interval, timestamp) DO UPDATE SET
        open = EXCLUDED.open,
        high = EXCLUDED.high,
        low = EXCLUDED.low,
        close = EXCLUDED.close,
        "adjClose" = EXCLUDED."adjClose",
        volume = EXCLUDED.volume
    `;

    const result = await prisma.$executeRawUnsafe(sql, ...params);
    totalInserted += result;
  }

  return totalInserted;
}

export async function getPrices(
  symbol: string,
  interval: string,
  startTimestamp: number,
  endTimestamp: number,
): Promise<Price[]> {
  return prisma.price.findMany({
    where: {
      symbol,
      interval,
      timestamp: {
        gte: startTimestamp,
        lte: endTimestamp,
      },
    },
    orderBy: { timestamp: 'asc' },
  });
}

/** Get distinct intervals that have been stored for a given symbol */
export async function getStoredIntervals(symbol: string): Promise<string[]> {
  const result = await prisma.price.findMany({
    where: { symbol },
    select: { interval: true },
    distinct: ['interval'],
  });
  return result.map((r) => r.interval);
}
