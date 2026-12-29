# check=skip=InvalidDefaultArgInFrom

# Built from the repo root, not from here: pnpm resolves a workspace from
# where pnpm-workspace.yaml is, and a context rooted at apps/api cannot see
# packages/shared at all.
#
#   docker build --build-arg NODE_VERSION=<as in package.json> -f apps/api/Dockerfile .
#
# bookworm-slim rather than alpine. Nothing here needs glibc — every runtime
# dependency is pure JavaScript — but the other tenant on the box is already
# on this base, so sharing it costs nothing and avoids musl being a variable
# nobody is testing.

# From package.json, so an image never runs another Node than the tests did. A
# build without it stops at the first line.
ARG NODE_VERSION
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo
# The base image already is the Node that package.json pins, so pnpm must not
# fetch it again, and must not reinstall when a script runs.
ENV PNPM_HOME=/pnpm CI=1 \
  pnpm_config_runtime=false \
  pnpm_config_verify_deps_before_run=false

# Manifests before source, so the install layer survives every change that is
# only code. All of them, even though only the API is being built: pnpm checks
# the lockfile against the whole workspace before it installs a part of it.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

# The pnpm that package.json names. Node's image has no corepack since 25.
RUN npm install --global --no-fund --no-update-notifier \
  "$(node -p "require('./package.json').packageManager.split('+')[0]")"

RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
  pnpm install --frozen-lockfile --filter @engram/api... --store-dir /pnpm-store

COPY tsconfig.test.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api

# `tsc -b` walks the project references, so this builds shared as well as the
# API. Both have to be compiled before the deploy below: pnpm copies what is
# on disk and would otherwise ship a package with no dist in it.
RUN pnpm --filter @engram/api... run build

# A self-contained tree with the workspace link resolved into a real directory
# and the dev dependencies gone. Nothing here is generated at install time, so
# there is no reason to carry the whole store into the runtime image.
RUN pnpm deploy --filter @engram/api --prod --legacy /out

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out /app

# Migrations run on boot rather than as a deploy step, so a container that
# starts is a container whose schema matches its code. Drizzle's migrations
# are generated SQL and forward-only; rolling an image back past a
# destructive one needs the backup, not a tag change.
COPY --chmod=0755 <<'ENTRYPOINT' /app/entrypoint.sh
#!/bin/sh
set -e
node dist/db/migrate.js
exec node dist/server.js
ENTRYPOINT

USER node

# The image carries its own check so compose does not have to describe it
# twice. `/health` says 503 while Postgres does not answer. Compose restarts
# nothing for that: it only shows, and holds a deploy until both are well.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||2012)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/app/entrypoint.sh"]
