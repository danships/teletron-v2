FROM node:24.22.2-slim AS corepack

FROM node:26.15.1-slim AS build
COPY --from=corepack /usr/local/lib/node_modules/corepack /usr/local/lib/node_modules/corepack
RUN ln -s /usr/local/lib/node_modules/corepack/dist/corepack.js /usr/local/bin/corepack && corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts --config.engine-strict=false && pnpm --config.engine-strict=false build

FROM node:26.15.1-slim AS dependencies
COPY --from=corepack /usr/local/lib/node_modules/corepack /usr/local/lib/node_modules/corepack
RUN ln -s /usr/local/lib/node_modules/corepack/dist/corepack.js /usr/local/bin/corepack && corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/hub/package.json apps/hub/
COPY apps/node/package.json apps/node/
COPY packages/protocol/package.json packages/protocol/
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends python3 make g++ >/dev/null
RUN pnpm install --prod --frozen-lockfile --ignore-scripts --config.engine-strict=false \
    && npm_config_build_from_source=true npm_config_nodedir=/usr/local pnpm --config.engine-strict=false --filter @teletron/hub rebuild better-sqlite3

FROM node:26.15.1-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=dependencies /app /app
COPY --from=build /app/apps/hub/dist apps/hub/dist/
COPY --from=build /app/packages/protocol/dist packages/protocol/dist/
USER node
CMD ["node", "apps/hub/dist/index.js"]


