FROM oven/bun:1 AS base
WORKDIR /app

# Install dependencies
FROM base AS deps
COPY package.json bun.lock* bun.lockb* ./
COPY prisma ./prisma/
RUN bun install --frozen-lockfile 2>/dev/null || bun install

# Generate Prisma client
RUN bunx prisma generate

# Production
FROM base AS production
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Generate Prisma client in production stage too
RUN bunx prisma generate

EXPOSE 3007

# Run migrations then start
CMD ["sh", "-c", "bunx prisma migrate deploy && bun src/index.ts"]
