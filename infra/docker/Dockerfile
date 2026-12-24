# syntax=docker/dockerfile:1
# Shared multi-stage build for Node services. Build one app with:
#   docker build -f infra/docker/Dockerfile --build-arg APP=api -t synchub-api .
#   docker build -f infra/docker/Dockerfile --build-arg APP=workers -t synchub-workers .
#   docker build -f infra/docker/Dockerfile --target web --build-arg APP=web -t synchub-web .
# `runtime` (api, workers) is the last stage, so it is the default target. BuildKit only runs
# the stages a target needs, so the web build skips `deploy`.
ARG NODE_VERSION=26
ARG APP

FROM node:${NODE_VERSION}-alpine AS base
ARG PNPM_VERSION=10.34.10
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
# Node 26 no longer bundles corepack, so install the pinned pnpm (matches packageManager).
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo

# ---- build: install everything and compile one app (plus its workspace deps) ----
FROM base AS build
ARG APP
# Web only: rewrites are resolved by `next build`, so the api address is baked into the image.
ARG API_INTERNAL_URL=http://api:3000
ENV NEXT_TELEMETRY_DISABLED=1
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps ./apps
COPY packages ./packages
COPY tsconfig.base.json turbo.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile
RUN API_INTERNAL_URL=${API_INTERNAL_URL} pnpm --filter "@synchub/${APP}..." build

# ---- deploy: prune to production deps for one app (api, workers) ----
FROM build AS deploy
ARG APP
RUN pnpm --filter "@synchub/${APP}" deploy --legacy --prod /out

# ---- web: Next.js standalone server (only the files the server imports) ----
FROM node:${NODE_VERSION}-alpine AS web
# HOSTNAME: Docker sets it to the container id, and Next binds to it; 0.0.0.0 listens everywhere.
ENV NODE_ENV=production PORT=3002 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
# Standalone output leaves out the static assets (JS chunks, CSS); the server serves them from here.
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
# Rebuilds X-Forwarded-For from the real peer before Next sees a request (ADR-022). Node runs the
# TypeScript directly, so these two files are copied as source.
COPY --from=build --chown=node:node /repo/apps/web/src/forwarded/client-ip.mts /repo/apps/web/src/forwarded/preload.mts ./apps/web/forwarded/
USER node
EXPOSE 3002
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "./apps/web/forwarded/preload.mts", "apps/web/server.js"]

# ---- runtime: small, non-root, no build tools (api, workers) ----
FROM node:${NODE_VERSION}-alpine AS runtime
ARG APP
ENV NODE_ENV=production
# Each app serves /healthz on this port (api: PORT, workers: METRICS_PORT).
ARG HEALTH_PORT=3000
ENV HEALTH_PORT=${HEALTH_PORT}
WORKDIR /app
COPY --from=deploy --chown=node:node /out ./
USER node
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.HEALTH_PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Exec form so Node is PID 1 and receives SIGTERM directly for graceful drain.
CMD ["node", "dist/main.js"]
