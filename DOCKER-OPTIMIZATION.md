# Docker build/storage optimizations

This revision keeps the existing development workflow (bind mounts, named
`node_modules` volumes, and Node's `--watch`) and the existing production
multi-stage image design.

## Changes made

- Enabled Dockerfile frontend 1.7 in Node-based Dockerfiles.
- Added BuildKit npm cache mounts to dependency installation steps. Downloaded
  npm package tarballs are kept in the BuildKit cache mount instead of being
  copied into large intermediate image layers.
- Added `--prefer-offline` to the no-lockfile fallback install path.
- Tightened the repository `.dockerignore` so local dependency trees, generated
  assets, editor files, logs, and local environment files are not sent as build
  context. `.env.example` remains included.
- Left runtime dependencies, service behavior, Compose volumes, ports, health
  checks, secrets, observability services, and hot reload commands unchanged.

## BuildKit requirement

Use a current Docker Desktop / BuildKit builder. The Dockerfiles use
`RUN --mount=type=cache`; legacy non-BuildKit builders cannot build these files.

## Recommended development commands

From this directory:

```sh
./scripts/setup-local.sh
docker compose -f docker-compose.yml -f docker-compose.dev.yml build
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
```

## Inspect storage

```sh
docker system df -v
docker buildx du
```

The cache mount reduces repeated npm download layers, but it does not make
already-existing BuildKit cache disappear. To reclaim unused build cache after
you have verified your current images work:

```sh
docker buildx prune -a
```

This removes unused build cache only; it does not delete images, containers,
or named volumes. The next build may take longer because removed build layers
must be recreated.

Avoid `docker system prune -a --volumes` if you want to preserve images and
database/monitoring volumes.

## Important note about image sizes

The image listing's `SIZE` values are not additive: Docker shares common base
and dependency layers. Use `UNIQUE SIZE` and `SHARED SIZE` in `docker system
df -v` to understand actual image storage. The four Prisma migration images
share substantial layers, so do not multiply their displayed image sizes by
four when estimating disk use.

## Reproducibility follow-up

The supplied project does not include `package-lock.json` files. The Dockerfiles
therefore fall back to `npm install`, which can resolve newer compatible
dependency versions on a later build. For fully reproducible builds, generate
and commit a package-lock.json for each independently built Node package, then
use `npm ci`. This revision does not invent lockfiles or silently change
dependency versions.
