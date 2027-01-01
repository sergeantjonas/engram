import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  pgView,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

/** The last run of each job that the API does once a day (`background.ts`). */
export { jobs } from '@vyoh/server/database';

export const titleKind = pgEnum('title_kind', ['show', 'movie']);

/**
 * How much of a `watch_event.watched_at` to believe.
 *
 * Something watched years ago and entered by hand carries a date the viewer
 * half-remembers, or none at all. Storing that alongside the timestamp keeps
 * the record honest: the UI can say "2019" rather than inventing 1 January, and
 * a query can still order every event on one column.
 *
 * Mirrors `WatchPrecision` in `@engram/shared`, the way `titleKind` mirrors
 * `TitleKind`: `apps/web` cannot import this package, so the union lives there
 * and the database shape agrees with it here.
 *
 * Declared most precise first, and `watch_state` orders on that. A value added
 * later lands at the end unless `ALTER TYPE ... ADD VALUE ... BEFORE` says
 * otherwise, which would silently make it the coarsest thing in the enum.
 */
export const watchPrecision = pgEnum('watch_precision', [
  'exact',
  'day',
  'month',
  'year',
  'unknown',
]);

/**
 * A film series as TMDB groups it: Dune: Part One belongs to the Dune
 * collection. Named the first time a film that belongs to one is fetched;
 * `fetched_at` is set once its parts have been asked for, which is the one
 * TMDB call per film that `backfill:metadata` makes beyond the details call.
 */
export const collections = pgTable('collection', {
  tmdbId: integer('tmdb_id').primaryKey(),
  name: text('name').notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }),
});

/**
 * One film of a collection, as TMDB lists it. Stored so the page can draw a
 * sibling that is not on record without asking TMDB; a part on record is
 * found by matching `tmdb_id` against `title.tmdb_id`, which is why this is
 * text like that column.
 */
export const collectionParts = pgTable(
  'collection_part',
  {
    collectionId: integer('collection_id')
      .notNull()
      .references(() => collections.tmdbId, { onDelete: 'cascade' }),
    tmdbId: text('tmdb_id').notNull(),
    name: text('name').notNull(),
    year: integer('year'),
    /** Full date where the year is not enough to order two parts from one year. */
    releaseDate: date('release_date'),
    posterPath: text('poster_path'),
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.tmdbId] })],
);

/**
 * A work, identified by external ids rather than anything Plex-internal.
 *
 * Never deleted. Media comes and goes underneath these rows, and outliving it
 * is the point of the project.
 */
export const titles = pgTable('title', {
  id: uuid('id').primaryKey().defaultRandom(),

  /**
   * Canonical key from `titleKey()`, e.g. `show:tvdb:392276`.
   *
   * Unique, so identity is enforced by the database rather than by whichever
   * ingest path happens to run first. A title whose canonical id is unknown has
   * no key and cannot be stored here — it goes to resolution instead.
   */
  key: text('key').notNull().unique(),

  kind: titleKind('kind').notNull(),

  tmdbId: text('tmdb_id'),
  tvdbId: text('tvdb_id'),
  imdbId: text('imdb_id'),

  name: text('name').notNull(),
  year: integer('year'),
  posterPath: text('poster_path'),
  /** The wide still, for a title page's header. Null far more often than a poster. */
  backdropPath: text('backdrop_path'),
  overview: text('overview'),

  /**
   * TMDB's status as given — `Returning Series`, `Ended`, `Canceled` for a
   * show, `Released` for a film. Refreshed rather than coalesced on every
   * fetch, unlike the artwork: a status is a fact that changes.
   */
  status: text('status'),
  /** The most recent aired episode's date. Null for a film. */
  lastAirDate: date('last_air_date'),
  /**
   * The episode TMDB expects next, when one is scheduled. An announced episode
   * may carry its numbers before it has a date; once it airs and nothing
   * follows, all three go, so a refresh writes the group as answered — null
   * included.
   */
  nextAirDate: date('next_air_date'),
  nextEpisodeSeason: integer('next_episode_season'),
  nextEpisodeNumber: integer('next_episode_number'),
  /**
   * A film's running time in minutes. Null for a show, whose time is the sum
   * of its episodes' `runtime_min`, and for a film TMDB has no figure for.
   */
  runtimeMin: integer('runtime_min'),
  /**
   * A film's credits, off the same details call. The director alone and the
   * three top-billed names: enough to say what the film is, not a cast list.
   * Null for a show, whose credits are per episode and not stored.
   */
  director: text('director'),
  cast: jsonb('top_cast').$type<string[]>(),
  collectionId: integer('collection_id').references(() => collections.tmdbId),

  metadataFetchedAt: timestamp('metadata_fetched_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const episodes = pgTable(
  'episode',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    season: integer('season').notNull(),
    number: integer('number').notNull(),
    name: text('name'),
    airDate: date('air_date'),
    runtimeMin: integer('runtime_min'),
    tmdbEpisodeId: text('tmdb_episode_id'),
    // Both off the season payload the backfill already fetches, so they cost
    // no TMDB call. Nullable: rows written before the columns existed, and
    // rows the Plex import created, stay empty until the backfill next runs.
    overview: text('overview'),
    /** The path as TMDB gives it; the CDN URL and size are the reader's choice. */
    stillPath: text('still_path'),
  },
  (t) => [
    unique('episode_title_season_number').on(t.titleId, t.season, t.number),
    // Referenced by the composite foreign keys of library_event and watch_event below.
    unique('episode_id_title').on(t.id, t.titleId),
  ],
);

/**
 * Whether the media is on disk right now.
 *
 * Separate from `intent` because the two are orthogonal: a show can be on disk
 * and abandoned, or wanted and absent. Written by Sonarr and Radarr webhooks,
 * whose delete events are the signal Plex never gives cleanly.
 */
export const libraryPresence = pgTable('library_presence', {
  titleId: uuid('title_id')
    .primaryKey()
    .references(() => titles.id, { onDelete: 'cascade' }),
  present: boolean('present').notNull(),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }),
  removedAt: timestamp('removed_at', { withTimezone: true }),
  source: text('source').notNull(),
});

/**
 * Every episode the last library walk found in Plex, by Plex's own numbering.
 *
 * A snapshot that each walk replaces, not a log: what is in Plex now is the
 * question, and Sonarr's events already say when a file came or went. Keyed by
 * season and number rather than to an `episode` row, because Plex numbers some
 * shows differently from TMDB, and a row the grid has no match for is itself
 * the evidence that it does. Rewritten only by a walk that counted its
 * episodes, since absence from it is read as absence from disk.
 */
export const libraryEpisodes = pgTable(
  'library_episode',
  {
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    season: integer('season').notNull(),
    number: integer('number').notNull(),
    /** When Plex added the file, from the leaf's `addedAt`. */
    addedAt: timestamp('added_at', { withTimezone: true }),
    /** The walk that last found it: every row carries the latest walk's time. */
    walkedAt: timestamp('walked_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.titleId, t.season, t.number] })],
);

/** `blocked` is a finished download Sonarr could not import without a hand. */
export const libraryEventKind = pgEnum('library_event_kind', [
  'grab',
  'import',
  'delete',
  'blocked',
]);

/**
 * What Sonarr did to one episode's file: grabbed a release for it, imported
 * it, or deleted it.
 *
 * Append-only for the reason `watch_event` is: each row is a fact a source
 * reported, and what is on disk now is a reading over them rather than a
 * column something has to keep current. Episode-grained where
 * `library_presence` is title-grained, because "the new episode is here" and
 * "it never came" are questions about one episode.
 */
export const libraryEvents = pgTable(
  'library_event',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    source: text('source').notNull(),
    /**
     * Derived at ingest, since Sonarr sends no id of its own:
     * `<episode key>@<kind>@<downloadId | episodeFile.id>`. The kind keeps a
     * file's import and its later delete two facts, and the episode keeps a
     * grab of a two-episode file two rows. Unique per source, so a delivery
     * arriving twice is one fact.
     */
    sourceEventId: text('source_event_id').notNull(),
    kind: libraryEventKind('kind').notNull(),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'restrict' }),
    episodeId: uuid('episode_id').notNull(),
    /** When it arrived. Sonarr's payloads carry no time of their own. */
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    /** Sonarr's own words for a blocked download: why it could not import. */
    detail: text('detail'),
    raw: jsonb('raw').notNull(),
  },
  (t) => [
    unique('library_event_source_id').on(t.source, t.sourceEventId),
    // Composite for the reason watch_event's is: two separate keys would let
    // a row name one title and another title's episode.
    foreignKey({
      columns: [t.titleId, t.episodeId],
      foreignColumns: [episodes.titleId, episodes.id],
      name: 'library_event_episode_fk',
    }).onDelete('restrict'),
    index('library_event_episode_idx').on(t.episodeId),
  ],
);

/** `blocked` is a download Sonarr asked a hand for, one alert per download. */
export const alertKind = pgEnum('alert_kind', ['ready', 'stuck', 'overdue', 'blocked']);

/**
 * Something worth telling the owner about an episode, decided once.
 *
 * Written before anything sends it, so a delivery that fails delays an alert
 * rather than losing it, and the key makes a second decision about the same
 * thing a conflict instead of a second message. Unlike the event tables this
 * holds decisions, not facts, so it cascades with its episode, or with its
 * title for a blocked download, which has none.
 */
export const alerts = pgTable(
  'alert',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /**
     * `<kind>@<episode key>`: one of each kind per episode, ever. A blocked
     * download is `blocked@<title key>@<downloadId>`, one per download.
     */
    key: text('key').notNull().unique(),
    kind: alertKind('kind').notNull(),
    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    /** Null for a blocked download, which can span a whole season. */
    episodeId: uuid('episode_id'),
    /**
     * How many episodes the viewer still had before this one when it was
     * decided, counted from the furthest one watched: 0 is "this is next".
     * Null when nothing of the show had been watched, when this one sits
     * behind the furthest watched, and for a special, which sits outside the
     * run.
     */
    behind: integer('behind'),
    /**
     * What the message says beyond its kind: for a blocked download, the
     * episodes still waiting and Sonarr's reasons, written when it is decided.
     */
    detail: text('detail'),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
    /** Null until the notify hub has taken it. */
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    /**
     * Set when the hub refused the message itself as malformed, which no
     * retry changes, so it is never sent again. Clearing it sends it again.
     */
    refusedAt: timestamp('refused_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      columns: [t.titleId, t.episodeId],
      foreignColumns: [episodes.titleId, episodes.id],
      name: 'alert_episode_fk',
    }).onDelete('cascade'),
    // This check and the others below spell out table and column, as their
    // migrations do. drizzle-kit writes `${t.behind}` without the table, reads
    // that as another rule, and generates a migration that changes nothing.
    check('alert_behind_nonnegative', sql`"alert"."behind" is null or "alert"."behind" >= 0`),
    check(
      'alert_delivered_or_refused',
      sql`"alert"."delivered_at" is null or "alert"."refused_at" is null`,
    ),
    // As text: the migration that adds 'blocked' to the enum runs in the same
    // transaction as this, where Postgres refuses the new value as a literal.
    check(
      'alert_episode_unless_blocked',
      sql`("alert"."kind"::text = 'blocked') = ("alert"."episode_id" is null)`,
    ),
  ],
);

/** Why plays may be missing: `OutageReason` in alerts/outage.ts says when each is meant. */
export const playOutageReason = pgEnum('play_outage_reason', [
  'tautulli-down',
  'plex-lost',
  'engram-away',
  'stop-lost',
]);

/**
 * A stretch in which the owner may have watched something that never reached
 * the record, kept until a walk with their plays has arrived. In the database
 * rather than in memory, because Engram being away is one of the reasons.
 */
export const playOutages = pgTable(
  'play_outage',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reason: playOutageReason('reason').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    /** Null while it lasts. */
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** When the walk that covers it arrived. Null means one is still due. */
    walkedAt: timestamp('walked_at', { withTimezone: true }),
    /** The key of the last message the hub took or refused, so a check does not repeat it. */
    noticeKey: text('notice_key'),
  },
  (t) => [
    unique('play_outage_started').on(t.reason, t.startedAt),
    check(
      'play_outage_ends_after_start',
      sql`"play_outage"."ended_at" is null or "play_outage"."ended_at" >= "play_outage"."started_at"`,
    ),
    check(
      'play_outage_walked_after_end',
      sql`"play_outage"."walked_at" is null or "play_outage"."ended_at" is not null`,
    ),
  ],
);

/**
 * When Tautulli was last asked whether it has Plex. One row: the gap since the
 * last check is how a start finds out how long Engram was away.
 */
export const playWatch = pgTable(
  'play_watch',
  {
    id: integer('id').primaryKey(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
  },
  () => [check('play_watch_one_row', sql`"play_watch"."id" = 1`)],
);

/** What the viewer wants, which is the thing Plex cannot express at all. */
export const intent = pgTable('intent', {
  titleId: uuid('title_id')
    .primaryKey()
    .references(() => titles.id, { onDelete: 'cascade' }),
  want: boolean('want').notNull().default(false),
  startedAt: timestamp('started_at', { withTimezone: true }),
  droppedAt: timestamp('dropped_at', { withTimezone: true }),

  /**
   * Set when the viewer says a title is not theirs and never was.
   *
   * A Plex shared with other viewers holds things nobody here will watch, and
   * the default view hides whatever this names. `want` cannot carry it: false
   * is every row's starting value and already means "no opinion", so
   * overloading it would make an undecided title and a rejected one the same
   * thing. Distinct from `droppedAt`, which is a title that was started.
   */
  excludedAt: timestamp('excluded_at', { withTimezone: true }),

  note: text('note'),
});

/**
 * Append-only record of something having been watched. Never mutated.
 *
 * `raw` keeps the original payload so a normalizer bug is recoverable by
 * re-derivation rather than being a permanent loss.
 */
export const watchEvents = pgTable(
  'watch_event',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    source: text('source').notNull(),

    /**
     * The id this event has in its source system.
     *
     * Unique per source, which is what makes ingest idempotent: backfill and
     * the nightly reconcile can re-run as often as they like and converge
     * rather than duplicate. That property is what lets webhooks be treated as
     * an optimization instead of the source of truth.
     */
    sourceEventId: text('source_event_id').notNull(),

    titleId: uuid('title_id')
      .notNull()
      .references(() => titles.id, { onDelete: 'restrict' }),
    episodeId: uuid('episode_id'),

    startedAt: timestamp('started_at', { withTimezone: true }),

    /**
     * Null only when the viewer genuinely does not know, which backfilling years
     * of television by hand makes the ordinary case rather than an edge one.
     * `seen` is the fact this project keeps; when it happened is metadata about
     * that fact, and demanding it would mean either refusing the row or
     * fabricating a date.
     *
     * Read it with `watchedPrecision`: a coarse entry stores the first instant
     * of the period it names, so 2019 is 2019-01-01.
     */
    watchedAt: timestamp('watched_at', { withTimezone: true }),
    watchedPrecision: watchPrecision('watched_precision').notNull(),

    /**
     * How many plays this one row stands for, where the source counts instead
     * of enumerating.
     *
     * Null for every source that writes a row per play — Plex history and
     * Tautulli — and for a mark by hand, which asserts that something was seen
     * rather than how often. The Plex library walk is the reason it exists: it
     * gives `viewCount` and a single `lastViewedAt`, so *how many times*
     * survives there even where *when* does not, and that is exactly the fact
     * that goes with the media when the media goes.
     *
     * See ingest-architecture.md § Claim grain and precedence.
     */
    plays: integer('plays'),

    durationSec: integer('duration_sec'),
    viewOffsetSec: integer('view_offset_sec'),
    percentComplete: real('percent_complete'),

    /**
     * Decided at ingest rather than taken from the source's own watched flag,
     * so one threshold applies across sources. Where a source reports progress
     * it comes from percentComplete, or from a stop after Tautulli said the
     * credits had started; Plex history reports none at all, and a row
     * existing there already means Plex judged it watched.
     */
    completed: boolean('completed').notNull(),

    accountId: text('account_id'),
    player: text('player'),
    platform: text('platform'),

    raw: jsonb('raw').notNull(),
    ingestedAt: timestamp('ingested_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('watch_event_source_id').on(t.source, t.sourceEventId),
    /**
     * Composite rather than two independent keys: separate FKs would each be
     * satisfied by an event naming one title and an episode belonging to
     * another, and watch_state would then report that episode under the wrong
     * show. MATCH SIMPLE skips the check when episode_id is null, so movies
     * are unaffected.
     */
    foreignKey({
      columns: [t.titleId, t.episodeId],
      foreignColumns: [episodes.titleId, episodes.id],
      name: 'watch_event_episode_fk',
    }).onDelete('restrict'),
    index('watch_event_title_idx').on(t.titleId),
    index('watch_event_watched_at_idx').on(t.watchedAt),
    /**
     * The two columns describe one thing, so the database holds them to it: a
     * missing date must say so, and an event claiming any precision must carry
     * the date that precision describes.
     */
    check(
      'watch_event_precision_date',
      sql`("watch_event"."watched_precision" = 'unknown') = ("watch_event"."watched_at" is null)`,
    ),
    /**
     * `play_count` takes the greatest of the play-grained rows and this, so a
     * bad value here silently inflates a figure rather than failing. Null is
     * the normal state — a source that enumerates plays has no count to give —
     * and zero would claim a watch that did not happen.
     */
    check(
      'watch_event_plays_positive',
      sql`"watch_event"."plays" is null or "watch_event"."plays" >= 1`,
    ),
  ],
);

/**
 * Why an unwatched episode is unwatched.
 *
 * `skipped` is a decision — filler, a recap, an episode deliberately passed
 * over. `missing` is an absence — it was never on disk to watch. The two look
 * identical in the history, which is the whole problem: ONE PIECE S2E5 sits
 * between a rewatch of E4 and a play of E6 and nothing in the record says
 * which of the two it was.
 */
export const gapReason = pgEnum('gap_reason', ['skipped', 'missing']);

/**
 * The viewer's own account of a hole in a season.
 *
 * Declared rather than derived. `library_presence` could in principle answer
 * `missing`, but it is per title and written by a Sonarr webhook that does not
 * exist yet — and more to the point, only the viewer knows whether they chose
 * to skip something. The record is what the owner asserts.
 *
 * One row per episode: this is a current answer, not a history of answers.
 * Changing your mind overwrites, and deleting the row means "no comment"
 * rather than "not skipped".
 */
export const episodeGaps = pgTable('episode_gap', {
  episodeId: uuid('episode_id')
    .primaryKey()
    .references(() => episodes.id, { onDelete: 'cascade' }),
  reason: gapReason('reason').notNull(),
  /** Free text, because "waiting for the dub" is not an enum value. */
  note: text('note'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A signed-in browser, which for this project is the owner's and nobody else's.
 *
 * Only the SHA-256 of the cookie's token is stored. A leaked backup then yields
 * nothing a caller can present, which is not true of a JWT signed with a key
 * that sits in the same environment as the dump.
 */
export const sessions = pgTable('session', {
  id: uuid('id').primaryKey().defaultRandom(),

  /** SHA-256 of the opaque token in the cookie, hex. The token itself is never stored. */
  tokenHash: text('token_hash').notNull().unique(),

  /**
   * Who the session was issued to, re-checked against `OWNER_GITHUB_USER_ID`
   * every time it is read rather than only when it was issued. Changing that
   * variable then ends every session at once instead of leaving cookies valid
   * until they expire.
   */
  githubUserId: text('github_user_id').notNull(),

  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),

  /**
   * Moved forward as the session is used, but only once the drift passes a
   * threshold: extending it on every request would make reading a session a
   * write, and this table is read on all of them.
   */
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),

  /**
   * The cap the sliding window cannot push past, so a session in continuous use
   * still ends rather than living forever.
   */
  absoluteExpiresAt: timestamp('absolute_expires_at', { withTimezone: true }).notNull(),
});

/**
 * The finished stops that end a viewing already counted.
 *
 * Tautulli reports every stop: twice within seconds at times, and once more
 * when someone stops at the credits and finishes later. Seeing something again
 * takes about its whole runtime, so a finished stop less than half of that
 * after the one before belongs to the same viewing. Ten minutes stands in for
 * a runtime nobody knows, which TMDB writes as 0.
 *
 * The rows stay where they are, each a stop that happened. Whatever counts or
 * lists viewings leaves these out, so the rule is here and nowhere else. The
 * title is there to join on beside the id: a read that names one title then
 * works out that title's stops alone, which joining on an episode does not give.
 */
export const repeatedStop = pgView('repeated_stop', {
  id: uuid('id').notNull(),
  titleId: uuid('title_id').notNull(),
}).as(sql`
  select id, title_id
  from (
    select
      we.id,
      we.title_id,
      we.watched_at - lag(we.watched_at) over (
        partition by we.title_id, we.episode_id
        order by we.watched_at, we.id
      ) as since_last,
      coalesce(nullif(e.runtime_min, 0), nullif(t.runtime_min, 0), 20)
        * interval '30 seconds' as half_runtime
    from watch_event we
      join title t on t.id = we.title_id
      left join episode e on e.id = we.episode_id
    where we.source = 'tautulli' and we.completed
  ) stops
  where since_last < half_runtime
`);

/**
 * Derived view of what has been seen.
 *
 * A view rather than a table: it cannot drift from the events it summarises,
 * and there is no rebuild step to forget to run. The data volume here is tiny
 * — a heavy year is a few thousand rows — so the cost of deriving on read is
 * irrelevant next to the cost of a stale projection.
 */
export const watchState = pgView('watch_state', {
  titleId: uuid('title_id').notNull(),
  episodeId: uuid('episode_id'),
  /**
   * Null when every event behind this row is undated, and equally when none of
   * them finished: stopping is not watching, so a play abandoned two minutes in
   * must not date the row as though the thing had been seen that day. Aggregates
   * skip nulls, so one dated event among several still yields a real first and
   * last — but any ordering on these columns has to say `nulls last` or Postgres
   * sorts the things you cannot date to the top.
   */
  firstWatchedAt: timestamp('first_watched_at', { withTimezone: true }),
  lastWatchedAt: timestamp('last_watched_at', { withTimezone: true }),
  /**
   * The precision of the event each boundary came from, not the best precision
   * in the group. A group holding a remembered 2019 and an exact play last week
   * would otherwise describe its own `first_watched_at` as exact, and the UI
   * would render the January that the precision column exists to prevent.
   *
   * `unknown` where the boundary is null, which is the same pairing the events
   * themselves are held to by `watch_event_precision_date`.
   */
  firstWatchedPrecision: watchPrecision('first_watched_precision').notNull(),
  lastWatchedPrecision: watchPrecision('last_watched_precision').notNull(),
  /**
   * Viewings, not claims. Six sources describe the same watching and a count of
   * rows would treble a single one; see the view's own SQL for the rule.
   */
  playCount: integer('play_count').notNull(),
  seen: boolean('seen').notNull(),
}).as(sql`
  select
    we.title_id,
    we.episode_id,
    -- Finished plays only, for the same reason play_count counts them: a
    -- play-grained source reports stopping, and a title sampled for two
    -- minutes would otherwise read as watched today everywhere a date is
    -- shown, while the episode under it still read unseen.
    min(watched_at) filter (where completed) as first_watched_at,
    -- Without a repeated stop, or a viewing that ran past midnight would be
    -- last watched on another day than the feed and the calendar have it.
    max(watched_at) filter (where completed and again.id is null) as last_watched_at,
    -- A null boundary collapses to unknown precision, the same pairing
    -- watch_event_precision_date holds the events themselves to.
    coalesce(
      (array_agg(watched_precision order by watched_at asc nulls last)
        filter (where completed))[1],
      'unknown'::watch_precision
    ) as first_watched_precision,
    coalesce(
      (array_agg(watched_precision order by watched_at desc nulls last)
        filter (where completed and again.id is null))[1],
      'unknown'::watch_precision
    ) as last_watched_precision,
    -- Viewings rather than claims. Sources differ in grain: Plex history and
    -- Tautulli write one row per play, so those are counted; the library walk
    -- writes one row per episode carrying its own total, so that is taken
    -- whole; a mark by hand asserts only that something was seen. The larger
    -- of the two wins because they describe the same viewing from different
    -- angles.
    --
    -- Completed rows only, because a play-grained source reports stopping and
    -- not finishing: Tautulli sends one row every time playback stops, so an
    -- episode watched over three sittings arrives as three rows of which one
    -- is a viewing. Plex history writes nothing it does not already consider
    -- watched, so this excludes none of it. A finished stop that repeats the
    -- one before is left out as well; repeated_stop says which.
    --
    -- The floor lifts to one only once something finished, which is what makes
    -- an episode known solely from a mark by hand read as watched once rather
    -- than never. A literal one would instead report a play for an episode
    -- that was started and abandoned, and the title header sums this column
    -- without asking whether the episode was seen.
    greatest(
      count(*) filter (
        where completed and source in ('plex-history', 'tautulli') and again.id is null
      ),
      coalesce(max(plays), 0),
      case when bool_or(completed) then 1 else 0 end
    )::int as play_count,
    bool_or(completed) as seen
  from watch_event we
    left join repeated_stop again on again.id = we.id and again.title_id = we.title_id
  group by we.title_id, we.episode_id
`);
