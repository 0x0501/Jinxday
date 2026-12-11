# One image for every Jinx Day process (web, worker, migrate); compose picks the command.
FROM oven/bun:1 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/feishu/package.json packages/feishu/
RUN bun install --frozen-lockfile
COPY . .
RUN cd apps/web && bun run build

FROM oven/bun:1-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
USER bun
EXPOSE 3000
CMD ["bun", "apps/web/server.prod.ts"]
