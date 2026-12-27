FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.19.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY apps/web/package.json apps/web/package.json
COPY packages/api-client/package.json packages/api-client/package.json
COPY packages/design-system/package.json packages/design-system/package.json
COPY packages/connectors/package.json packages/connectors/package.json
COPY packages/creative/package.json packages/creative/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/knowledge/package.json packages/knowledge/package.json
RUN pnpm install --frozen-lockfile
COPY apps/analytics-collector apps/analytics-collector
COPY packages/analytics-store packages/analytics-store
COPY packages/module-contracts/src/countries.ts packages/module-contracts/src/analytics-*.ts packages/module-contracts/src/
COPY packages/analytics-sdk packages/analytics-sdk
RUN node packages/analytics-sdk/build.mjs
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
WORKDIR /app
ENV NODE_ENV=production ANALYTICS_COLLECTOR_HOST=0.0.0.0
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 4401
CMD ["node", "--import", "tsx", "apps/analytics-collector/src/main.ts"]
