# syntax=docker/dockerfile:1.7
#
# One multi-stage build for the three AdControl services. Build a service by its target:
#   docker build -f docker/Dockerfile --target api     -t adcontrol-api .
#   docker build -f docker/Dockerfile --target workers -t adcontrol-workers .
#   docker build -f docker/Dockerfile --target web     -t adcontrol-web .
# Images contain no secrets: every credential is supplied at runtime through environment variables.
#
# Behind a TLS-inspecting proxy, pass its CA as a build secret (it is never written into an image layer):
#   docker build --secret id=build_ca,src=/path/to/proxy-ca.crt ...

ARG NODE_IMAGE=node:22-bookworm-slim
# Selects the final image when no --target is given (platforms such as Railway build the last stage): api | workers | web
ARG SERVICE=web

# ---------------------------------------------------------------- toolchain
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    NEXT_TELEMETRY_DISABLED=1
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /repo

# ---------------------------------------------------------------- dependencies (cached on the lockfile)
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/workers/package.json apps/workers/
COPY packages/core/package.json packages/core/
COPY packages/database/package.json packages/database/
COPY packages/provider-types/package.json packages/provider-types/
COPY packages/shared/package.json packages/shared/
COPY packages/validation/package.json packages/validation/
RUN --mount=type=cache,id=adcontrol-pnpm,target=/pnpm/store \
    --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca npm_config_cafile=/run/secrets/build_ca; fi; \
    pnpm install --frozen-lockfile

# ---------------------------------------------------------------- build
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm --filter @adcontrol/api build && pnpm --filter @adcontrol/workers build
# The web app proxies /api to this address when it is reached without Nginx in front (rewrites are fixed at build time).
ARG API_INTERNAL_URL=http://api:4000
RUN API_INTERNAL_URL=${API_INTERNAL_URL} pnpm --filter @adcontrol/web build
# Pruned production node_modules for the two Node services (workspace packages are bundled into dist).
RUN --mount=type=cache,id=adcontrol-pnpm,target=/pnpm/store \
    --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca npm_config_cafile=/run/secrets/build_ca; fi; \
    pnpm --filter @adcontrol/api deploy --prod --legacy /deploy/api \
 && pnpm --filter @adcontrol/workers deploy --prod --legacy /deploy/workers

# ---------------------------------------------------------------- api
FROM ${NODE_IMAGE} AS api
ENV NODE_ENV=production \
    API_PORT=4000 \
    MIGRATIONS_DIR=/app/migrations \
    STORAGE_LOCAL_DIR=/app/storage
WORKDIR /app
COPY --from=build /deploy/api/package.json ./package.json
COPY --from=build /deploy/api/node_modules ./node_modules
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/packages/database/migrations ./migrations
RUN mkdir -p /app/storage && chown node:node /app/storage
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/api/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/server.js"]

# ---------------------------------------------------------------- workers
FROM ${NODE_IMAGE} AS workers
ENV NODE_ENV=production \
    STORAGE_LOCAL_DIR=/app/storage
WORKDIR /app
COPY --from=build /deploy/workers/package.json ./package.json
COPY --from=build /deploy/workers/node_modules ./node_modules
COPY --from=build /repo/apps/workers/dist ./dist
RUN mkdir -p /app/storage && chown node:node /app/storage
USER node
# No HTTP port: liveness is the worker heartbeat shown on Settings → System (and /api/system/status).
CMD ["node", "--enable-source-maps", "dist/index.js"]

# ---------------------------------------------------------------- web
FROM ${NODE_IMAGE} AS web
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/web/server.js"]

# ---------------------------------------------------------------- default target, chosen by the SERVICE build arg
FROM ${SERVICE} AS final
