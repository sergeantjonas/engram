# Engram

A personal, self-hosted record of everything watched on Plex.

Plex tracks watch state against library items. Delete the media and that history
degrades with it, so the answer to "have I already seen this?" quietly rots as
the disk gets cleaned up. Engram keeps its own durable record, keyed to external
IDs rather than Plex's internal ones, so the history survives the media.

## Design

**Identity is external.** Plex `ratingKey`s are ephemeral: delete a series and
re-add it and every key changes. Engram stores TMDB / TVDB / IMDb IDs plus
season and episode number, which survive a re-download.

**Events are append-only.** A `watch_event` is a fact that happened. Whether
something counts as "seen" is a projection derived from those events and can be
rebuilt at any time. Raw ingest payloads are kept alongside the parsed rows, so
a normalizer bug is recoverable rather than lossy. The one retraction is a mark
entered by hand, which is a claim rather than an observation and can simply be
the wrong one; nothing an ingest reported can be deleted through the API.

**Webhooks are an optimization, not the source of truth.** Plex does not always
emit a clean playback-stop (app killed, network drop, server restart), so a
push-only design silently loses episodes. Tautulli's webhook gives freshness; a
nightly walk of the Plex library gives correctness. Ingest is idempotent on
`(source, source_event_id)`, so reconciliation is free to re-run.

**Metadata is cached locally.** Titles, runtimes, air dates and poster paths come
from TMDB and are stored here; the images load from TMDB's CDN. The moment the UI
has to ask Plex for a poster, the dependency this project exists to remove is back.

## Architecture

```mermaid
flowchart LR
  tautulli[Tautulli] -->|webhook| api["src/server"]
  sonarr[Sonarr] -->|webhook| api
  walker["engram-walker<br/>nightly Plex library walk"] --> api
  owner["The owner, by hand"] --> web["src/web"] --> api
  tmdb[TMDB] -->|metadata| api

  api --> events[("watch_event<br/>append-only")] --> state["watch_state<br/>a view"]
  api --> library[("library_event,<br/>library_episode")] --> alert[("alert")] --> hub["notify.vyoh.gg<br/>to Discord"]
```

Plays and library changes are pushed to the API. It never connects to Plex,
Tautulli or Sonarr, and it writes nothing back to them. Plex's own history came
in once, from a dump.

It is one package, and one server at one address: Fastify answers under `/api`
and serves the built page for the rest.

- `src/server` — Fastify. The Tautulli and Sonarr webhooks, the library ingest
  route, the owner's own marks, TMDB enrichment and episode alerts. The migrations
  are in `src/server/db/migrations`.
- `src/web` — Vite + React SPA. TanStack Router and Query, Tailwind with Radix
  primitives.
- `src/contract` — types and the GUID normalizer, shared by both and by `tools/`.
- `tests/` — what is asked of the built image, in a browser. The other tests are
  beside the code.
- `tools/` — the library walker, which runs nightly beside Plex as the
  `engram-walker` image, and one-shot scripts: the Plex history archiver and the
  id resolver.
- `portfolio/` and three files in `scripts/` — what Prism shows, and its pictures.
- `platform.jsonc` — what the server needs to run this: the address, the database,
  the memory and the names of the secrets.
- `ops/`, `deploy/` and `compose.prod.yaml` — what the live site runs on until it
  moves to the author's platform: backup and heartbeat scripts, with the nginx and
  systemd files.

### Why Fastify and not NestJS

The author's other project, `vyoh.gg`, is NestJS + Prisma, and this one
deliberately is not. Engram has one user and fewer than thirty routes;
`buildApp({ config, tmdb, github, notify })` is the entire dependency graph, which
is a thing to read rather than a container to configure. The API's whole
runtime dependency list is `fastify`, `drizzle-orm`, `pg`, `zod` and
`@vyoh/server`, which starts and stops the server, opens the database, serves the
page, refuses a change that a page of another site sends, and answers `/health`, as
in the author's other projects — no decorators, no `reflect-metadata`, nothing
between the request and the function that answers it.

The divergence is not free, and the cost is worth stating: porting `vyoh.gg`'s
GitHub OAuth flow meant translating controllers into route functions, guards
into `onRequest` hooks, DTOs into zod schemas, and hand-writing the
`Set-Cookie` serialisation Express gives NestJS for nothing. Roughly sixty lines
exist here that would not exist on the other stack. Consistency between the two
projects would have avoided that; the smaller surface was judged worth it.

## Status

Live at <https://engram.vyoh.gg> since 2026-09-21. Plays arrive on their own, and
a recently aired episode of a followed show sends a Discord alert when it lands. The web app has the wall,
title pages, a year view, search and add, and the owner's settings with an export.

`main` is ready for the author's platform and does not go live yet. Until the move,
the live site is built from the branch `live`, which takes urgent repairs only.
`scripts/deploy.sh` puts it on the VPS, and `scripts/deploy-walker.sh` puts the walker
on the host beside Plex. The account is in
[go-live.md](docs/working-notes/go-live.md).

## Getting started

```bash
cp .env.example .env     # add your Plex token
pnpm dump:history        # archive Plex's own history before it degrades
```

The history dump is time-sensitive and standalone: it needs nothing else in
this repo, and it captures data that is actively decaying.

### Running it

```bash
pnpm install
pnpm dev                 # the database, the server and the page, watched
```

This needs Docker, for a Postgres of its own that starts empty and keeps its data.
The migrations run by themselves. `pnpm platform database reset` starts it over.

The page is on `http://localhost:2011`, and passes `/api` on to the server on
`http://localhost:2012`. Both ports are fixed: a sign-in comes back from GitHub to
2012, which is registered there, and goes on to 2011. Use `localhost` and not
`127.0.0.1`, because the session cookie is for that one name.

It runs without an `.env`, on the example secrets in `platform.jsonc`. What `.env`
has goes first. Signing in needs an OAuth app of your own in it, and search needs a
TMDB key. What is not secret, such as the address of the live site and whose plays
count, is in `src/server/settings.ts`. On a laptop the server calls nobody by itself,
so no alerts go out: `pnpm dev` sets `EXAMPLE_SECRETS`.

`pnpm db:generate` writes a migration from `src/server/db/schema.ts`.

`pnpm verify` runs every check, builds the image and tests it in a browser, as the
pipeline does. It needs Docker, and Chromium and WebKit once:
`pnpm exec playwright install chromium webkit`.

### Filling it

```bash
pnpm resolve:ids         # finds the external ids of the history dump
pnpm import:plex         # the history dump, with those ids
pnpm dump:library        # a walk of the library, to tools/out/
pnpm import:library      # that walk
pnpm backfill:episodes   # the episodes that TMDB lists
pnpm backfill:metadata   # posters, runtimes and the rest
```

The two imports and the two backfills write to the database of `pnpm dev`, which
`platform database run` gives them. They ignore a `DATABASE_URL` in `.env`, so they
cannot reach another database by accident. The backfills also want a TMDB key and the
secrets without which the server does not start, so fill those in first: the webhook's,
the OAuth app's and the one that signs the state.

### The pictures

`pnpm run pictures` takes the pictures in `portfolio/` again, which is what Prism, a
site with a room for each of the author's apps, shows of this one. It opens the built
web app with made-up titles from `scripts/made-up.ts`, on a Mac for the letters on the
posters. It needs Chromium once: `pnpm exec playwright install chromium`.

### Who may ask what

The record reads without a session: the wall, a title and its activity, the
history, what is next and what is playing answer anyone, so a bare `curl` of
`GET /api/titles` gets the wall. The owner's writes need an owner session, and so do
the export and `GET /api/search`, which spends the TMDB key. Tautulli, Sonarr and the
library walk each present a shared secret instead. `GET /api/titles` and
`GET /api/titles/:id` answer the owner more fully than a stranger — excluded
titles and the notes on a hole are the owner's alone. Sign in from the SPA's
header.

## Notes

Design and planning live in [docs/working-notes/](docs/working-notes/). Start
with [open-work.md](docs/working-notes/open-work.md) for what's next, or
[plex-api-findings.md](docs/working-notes/plex-api-findings.md) for what the
Plex API actually returns.
