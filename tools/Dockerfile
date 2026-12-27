# check=skip=InvalidDefaultArgInFrom

# The nightly library walk, run on the Bytesized slot by a systemd user timer.
# It holds the Plex token there and posts the walk to Engram, which is what
# keeps the token off the box the database is on.
#
# Built from the repo root, like the API image: the tools import
# @engram/shared by name, and it is compiled from the workspace.
#
#   docker build --build-arg NODE_VERSION=<as in package.json> -f tools/Dockerfile .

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

# Every manifest, for the reason the API image gives: pnpm checks the lockfile
# against the whole workspace before it installs a part of it.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

# The pnpm that package.json names. Node's image has no corepack since 25.
RUN npm install --global --no-fund --no-update-notifier \
  "$(node -p "require('./package.json').packageManager.split('+')[0]")"

RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
  pnpm install --frozen-lockfile --filter @engram/shared... --store-dir /pnpm-store

COPY packages/shared packages/shared
RUN pnpm --filter @engram/shared run build

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Shared has no dependencies of its own, so its manifest and its dist are the
# whole package, and the tools need nothing else from npm. Node finds it by
# walking up from tools/ to this node_modules.
COPY --from=build /repo/packages/shared/package.json node_modules/@engram/shared/
COPY --from=build /repo/packages/shared/dist node_modules/@engram/shared/dist
COPY tools/dump-library.mjs tools/ingest-client.mjs tools/plex-client.mjs tools/

# Without a target the walk is meant for tools/out, which this user cannot
# create, so a run would take the token to plex.tv, walk the whole library,
# and only then die. This image exists to post, so it refuses before anything
# leaves the container.
COPY --chmod=0755 <<'ENTRYPOINT' /app/walk.sh
#!/bin/sh
set -e
: "${ENGRAM_INGEST_URL:?is not set: this image posts the walk, it does not keep it}"
exec node tools/dump-library.mjs
ENTRYPOINT

USER node
ENTRYPOINT ["/app/walk.sh"]
