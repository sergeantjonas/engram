# check=skip=InvalidDefaultArgInFrom

# Built from the repo root, for the same reason the API is:
#
#   docker build --build-arg NODE_VERSION=<as in package.json> -f apps/web/Dockerfile .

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

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

# The pnpm that package.json names. Node's image has no corepack since 25.
RUN npm install --global --no-fund --no-update-notifier \
  "$(node -p "require('./package.json').packageManager.split('+')[0]")"

RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
  pnpm install --frozen-lockfile --filter @engram/web... --store-dir /pnpm-store

COPY tsconfig.test.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web

# Baked into the bundle, which is why DNS has to be settled before this image
# is built rather than before it is deployed: the origin the SPA calls is a
# string in the JavaScript, not something it reads at runtime. It is public by
# the time anyone can view source, so it is a build argument rather than a
# secret — a credential here would sit in `docker history` on a public image.
ARG VITE_API_ORIGIN
RUN test -n "$VITE_API_ORIGIN" || (echo "VITE_API_ORIGIN is required" && exit 1)
ENV VITE_API_ORIGIN=$VITE_API_ORIGIN

RUN pnpm --filter @engram/shared run build \
  && pnpm --filter @engram/web run build

# nginx rather than a node process: this is a static bundle, and the host's
# nginx in front of it is doing the TLS and the routing either way.
FROM nginx:1.30-alpine AS runtime

# Every path that is not a file is the SPA's entry point, or a reload on
# /titles/<id> is a 404 from a server that has never heard of the route.
# Hashed assets are immutable by construction; index.html must not be, or a
# deploy leaves browsers holding the previous build's script tags.
COPY <<'CONF' /etc/nginx/conf.d/default.conf
server {
    listen 2011;
    root /usr/share/nginx/html;

    location /healthz { access_log off; return 200 "ok\n"; }

    location /assets/ {
        try_files $uri =404;
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    location / {
        try_files $uri $uri/ /index.html;
        add_header Cache-Control "no-cache";
    }
}
CONF

COPY --from=build /repo/apps/web/dist /usr/share/nginx/html

EXPOSE 2011
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:2011/healthz >/dev/null || exit 1
