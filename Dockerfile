# syntax=docker/dockerfile:1.7
# Tidepool: little discoveries, washed up daily.

ARG NODE_VERSION=24

# ---------------------------------------------------------------- build
FROM node:${NODE_VERSION}-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
COPY dev/package.json dev/
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY shared shared
COPY server server
COPY web web
ARG VERSION=dev
ENV TIDEPOOL_VERSION=${VERSION}
RUN npm run build

# ---------------------------------------------------------------- production deps
FROM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
COPY dev/package.json dev/
RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --workspace=server --include-workspace-root=false --no-audit --no-fund \
 && rm -rf node_modules/@tidepool

# ---------------------------------------------------------------- runtime
FROM node:${NODE_VERSION}-alpine
ARG VERSION=dev
LABEL org.opencontainers.image.title="Tidepool" \
      org.opencontainers.image.description="Find, preview and grab music from Tidal through tidarr, matched to your Navidrome library." \
      org.opencontainers.image.source="https://github.com/au12/Tidepool" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${VERSION}"

RUN apk add --no-cache tini su-exec tzdata \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /opt/yarn* /usr/local/bin/yarn*

WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /src/server/dist ./dist
COPY --from=build /src/web/dist ./web
COPY docker/entrypoint.sh /usr/local/bin/tidepool-entrypoint
RUN chmod 0755 /usr/local/bin/tidepool-entrypoint

ENV NODE_ENV=production \
    PORT=8433 \
    CONFIG_DIR=/config \
    WEB_DIR=/app/web \
    PUID=99 \
    PGID=100 \
    UMASK=027

EXPOSE 8433
VOLUME ["/config"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" >/dev/null || exit 1

ENTRYPOINT ["/sbin/tini", "--", "tidepool-entrypoint"]
CMD ["node", "--disable-warning=ExperimentalWarning", "--max-old-space-size=384", "dist/supervisor.js"]
