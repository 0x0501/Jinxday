# One image for every Jinx Day process (web, worker, migrate); compose picks the command.
FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/web/package.json apps/web/
COPY apps/edge/package.json apps/edge/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/feishu/package.json packages/feishu/
# the Cloudflare Worker (apps/edge) is deployed separately; skip its toolchain
RUN bun install --frozen-lockfile --filter '!@jinx/edge'
COPY . .
RUN cd apps/web && bun run build
# Bundle each process with its dependencies, so the image needs no node_modules:
#   /out/web      the HTTP server, with the built site in web/dist/client
#   /out/worker   the background worker
#   /out/migrate  the migration runner, reading /out/drizzle
RUN bun build apps/web/server.prod.ts --target=bun --splitting --outdir=/out/web \
 && mkdir -p /out/web/dist && cp -r apps/web/dist/client /out/web/dist/client \
 && bun build apps/web/src/server/worker/main.ts --target=bun --splitting --outdir=/out/worker \
 && bun build packages/db/src/migrate.ts --target=bun --outdir=/out/migrate \
 && cp -r packages/db/drizzle /out/drizzle

FROM oven/bun:1-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out /app
USER bun
EXPOSE 3000
CMD ["bun", "web/server.prod.js"]
