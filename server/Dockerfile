# syntax=docker/dockerfile:1
# One image, three processes (api / bot / worker) selected by the compose `command`.

FROM node:24-alpine AS base
WORKDIR /app
RUN apk add --no-cache tini

# ── Full dependencies (build + migrations) ──
FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM deps AS build
COPY tsconfig.json tsconfig.build.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
COPY scripts ./scripts
# prisma generate does not connect to the database; the URL is only a placeholder.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate && npm run build

# ── Migration runner: has the Prisma CLI; runs `migrate deploy` + idempotent seed ──
FROM build AS migrate
ENV NODE_ENV=production
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/prisma/seed.js"]

# ── Production runtime: no dev dependencies, non-root user ──
FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
USER node
EXPOSE 4000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/src/main.js"]
