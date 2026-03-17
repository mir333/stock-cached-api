-- CreateTable
CREATE TABLE "tickers" (
    "id" SERIAL NOT NULL,
    "symbol" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "exchangeName" TEXT NOT NULL DEFAULT '',
    "instrumentType" TEXT NOT NULL DEFAULT 'EQUITY',
    "regularMarketPrice" DOUBLE PRECISION,
    "previousClose" DOUBLE PRECISION,
    "lastSyncAt" TIMESTAMP(3),
    "syncStatus" TEXT NOT NULL DEFAULT 'pending',
    "syncError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tickers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prices" (
    "id" SERIAL NOT NULL,
    "tickerId" INTEGER NOT NULL,
    "symbol" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "timestamp" INTEGER NOT NULL,
    "open" DOUBLE PRECISION NOT NULL,
    "high" DOUBLE PRECISION NOT NULL,
    "low" DOUBLE PRECISION NOT NULL,
    "close" DOUBLE PRECISION NOT NULL,
    "adjClose" DOUBLE PRECISION NOT NULL,
    "volume" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tickers_symbol_key" ON "tickers"("symbol");

-- CreateIndex
CREATE UNIQUE INDEX "prices_symbol_interval_timestamp_key" ON "prices"("symbol", "interval", "timestamp");

-- CreateIndex
CREATE INDEX "prices_symbol_interval_timestamp_idx" ON "prices"("symbol", "interval", "timestamp");

-- AddForeignKey
ALTER TABLE "prices" ADD CONSTRAINT "prices_tickerId_fkey" FOREIGN KEY ("tickerId") REFERENCES "tickers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
