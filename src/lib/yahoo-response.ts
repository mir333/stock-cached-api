import type { Ticker, Price } from '@prisma/client';

// ─── Yahoo Finance v8 response types ────────────────────

export interface YahooChartResult {
  meta: {
    currency: string;
    symbol: string;
    exchangeName: string;
    instrumentType: string;
    regularMarketPrice: number;
    previousClose: number;
  };
  timestamp: number[];
  indicators: {
    quote: Array<{
      open: (number | null)[];
      high: (number | null)[];
      low: (number | null)[];
      close: (number | null)[];
      volume: (number | null)[];
    }>;
    adjclose: Array<{
      adjclose: (number | null)[];
    }>;
  };
}

export interface YahooChartResponse {
  chart: {
    result: YahooChartResult[] | null;
    error: null | { code: string; description: string };
  };
}

// ─── Build Yahoo-format response from DB rows ───────────

export function buildChartResponse(
  ticker: Ticker,
  prices: Price[],
): YahooChartResponse {
  if (prices.length === 0) {
    return {
      chart: {
        result: [
          {
            meta: buildMeta(ticker),
            timestamp: [],
            indicators: {
              quote: [{ open: [], high: [], low: [], close: [], volume: [] }],
              adjclose: [{ adjclose: [] }],
            },
          },
        ],
        error: null,
      },
    };
  }

  const timestamps: number[] = [];
  const opens: (number | null)[] = [];
  const highs: (number | null)[] = [];
  const lows: (number | null)[] = [];
  const closes: (number | null)[] = [];
  const volumes: (number | null)[] = [];
  const adjcloses: (number | null)[] = [];

  for (const p of prices) {
    timestamps.push(p.timestamp);
    opens.push(p.open);
    highs.push(p.high);
    lows.push(p.low);
    closes.push(p.close);
    volumes.push(Number(p.volume));
    adjcloses.push(p.adjClose);
  }

  return {
    chart: {
      result: [
        {
          meta: buildMeta(ticker, prices),
          timestamp: timestamps,
          indicators: {
            quote: [
              {
                open: opens,
                high: highs,
                low: lows,
                close: closes,
                volume: volumes,
              },
            ],
            adjclose: [{ adjclose: adjcloses }],
          },
        },
      ],
      error: null,
    },
  };
}

function buildMeta(
  ticker: Ticker,
  prices?: Price[],
): YahooChartResult['meta'] {
  const lastPrice = prices?.at(-1);
  const prevPrice = prices?.at(-2);

  return {
    currency: ticker.currency,
    symbol: ticker.symbol,
    exchangeName: ticker.exchangeName,
    instrumentType: ticker.instrumentType,
    regularMarketPrice:
      ticker.regularMarketPrice ?? lastPrice?.close ?? 0,
    previousClose:
      ticker.previousClose ?? prevPrice?.close ?? 0,
  };
}

// ─── Error response ─────────────────────────────────────

export function buildErrorResponse(
  code: string,
  description: string,
): YahooChartResponse {
  return {
    chart: {
      result: null,
      error: { code, description },
    },
  };
}
