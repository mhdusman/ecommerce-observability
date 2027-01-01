# syntax=docker/dockerfile:1.7
# Build the generated Prisma Client in an isolated stage.
FROM node:22-alpine AS prisma-client
WORKDIR /app
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    apk add --no-cache openssl \
 && npm init -y \
 && npm install --no-save --no-audit --no-fund prisma@6.2.0 @prisma/client@6.2.0
COPY prisma ./prisma
RUN npx prisma generate

# Install only dependencies needed by the running API.
FROM node:22-alpine AS production-deps
WORKDIR /app
RUN apk add --no-cache openssl
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund; \
    else npm install --omit=dev --no-audit --no-fund --prefer-offline; fi

# Small production API image.
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache openssl
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=prisma-client /app/node_modules/.prisma ./node_modules/.prisma
COPY src ./src
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]

# Migration-only image: Prisma CLI and migration files, not the API's full dependencies.
FROM node:22-alpine AS migration
WORKDIR /app
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    apk add --no-cache openssl \
 && npm init -y \
 && npm install --no-save --no-audit --no-fund prisma@6.2.0
COPY prisma ./prisma
ENV NODE_ENV=production
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]
