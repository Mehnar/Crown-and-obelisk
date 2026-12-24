FROM node:22-alpine AS builder
WORKDIR /app

# Copy workspace manifests first for clean layer caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/data/package.json packages/data/
COPY packages/core/package.json packages/core/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/

RUN npm ci

# Copy sources and build all packages
COPY packages ./packages
RUN npm run build

# Runtime image
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4080

COPY package.json package-lock.json ./
COPY packages/data/package.json packages/data/
COPY packages/core/package.json packages/core/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/

RUN npm ci --omit=dev

COPY --from=builder /app/packages/data/dist ./packages/data/dist
COPY --from=builder /app/packages/core/dist ./packages/core/dist
COPY --from=builder /app/packages/server/dist ./packages/server/dist
COPY --from=builder /app/packages/client/dist ./packages/client/dist

EXPOSE 4080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD sh -c 'wget -qO- "http://127.0.0.1:${PORT:-4080}/health" || exit 1'

CMD ["node", "packages/server/dist/index.js"]
