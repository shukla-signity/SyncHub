# syntax=docker/dockerfile:1
# Shared multi-stage build for Node services. Build one app with:
#   docker build -f infra/docker/Dockerfile --build-arg APP=api -t synchub-api .
#   docker build -f infra/docker/Dockerfile --build-arg APP=workers -t synchub-workers .
ARG NODE_VERSION=26
ARG APP

FROM node:${NODE_VERSION}-alpine AS base
ARG PNPM_VERSION=10.34.10
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
# Node 26 no longer bundles corepack, so install the pinned pnpm (matches packageManager).
RUN npm install -g pnpm@${PNPM_VERSION}
WORKDIR /repo

# ---- build: install everything, compile, then prune to production deps for one app ----
FROM base AS build
ARG APP
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps ./apps
COPY packages ./packages
COPY tsconfig.base.json turbo.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile
RUN pnpm --filter "@synchub/${APP}..." build
RUN pnpm --filter "@synchub/${APP}" deploy --legacy --prod /out

# ---- runtime: small, non-root, no build tools ----
FROM node:${NODE_VERSION}-alpine AS runtime
ARG APP
ENV NODE_ENV=production
# Each app serves /healthz on this port (api: PORT, workers: METRICS_PORT).
ARG HEALTH_PORT=3000
ENV HEALTH_PORT=${HEALTH_PORT}
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.HEALTH_PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Exec form so Node is PID 1 and receives SIGTERM directly for graceful drain.
CMD ["node", "dist/main.js"]
