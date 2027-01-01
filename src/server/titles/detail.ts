import { sql } from 'drizzle-orm';
import type { WatchPrecision } from '../../contract/index.ts';
import type { Database } from '../db/client.ts';
import { MANUAL_SOURCE } from '../watch/plan.ts';
import { listTitles, type TitleSummary, withoutIntent } from './list.ts';
import { deriveState, type TitleState } from './plan.ts';

/** What the viewer has said about a hole, if anything. */
export interface EpisodeGap {
  reason: 'skipped' | 'missing';
  note: string | null;
}

/** One cell of the grid. */
export interface EpisodeCell {
  id: string;
  number: number;
  name: string | null;
  airDate: string | null;
  runtimeMin: number | null;
  /** Both null until `backfill:episodes` has run since the columns existed. */
  overview: string | null;
  stillPath: string | null;
  seen: boolean;
  playCount: number;
  /**
   * How many of those plays this record was told about by hand, which is how
   * many can be taken back. A play Plex reported is not one of them.
   */
  manualPlays: number;
  /**
   * Each boundary carries the precision of the event it came from, not the best
   * precision in the group: a remembered 2019 and an exact play last week must
   * not collapse into one that claims to be both.
   */
  firstWatchedAt: string | null;
  firstWatchedPrecision: WatchPrecision | null;
  lastWatchedAt: string | null;
  lastWatchedPrecision: WatchPrecision | null;
  /** True when TMDB does not list this episode, so nothing can ever label it. */
  unmatched: boolean;
  /**
   * Null means no comment rather than "not skipped" — the viewer has simply
   * never said. Left on an episode that is later watched it goes stale rather
   * than wrong: `seen` is the fact, and this was only ever an account of why
   * it was not.
   */
  gap: EpisodeGap | null;
}

export interface SeasonGrid {
  season: number;
  episodes: EpisodeCell[];
}

/**
 * What the title is keyed and cross-referenced by.
 *
 * On the detail response rather than on `TitleSummary`: identity is the first
 * thing this project is about, but the wall draws three hundred cards that have
 * no use for it.
 */
export interface ExternalIds {
  tmdb: string | null;
  tvdb: string | null;
  imdb: string | null;
}

/**
 * The title page's figure row, specials excluded so it agrees with the seen
 * fraction beside it.
 *
 * Derived here rather than summed from the grid on the page. A film has no
 * episode rows at all — its `watch_state` row carries a null episode — so a
 * client counting cells can only ever answer for a show. Each boundary keeps
 * the precision of the event it came from, not the finest precision present: a
 * remembered 2019 is genuinely the first watch even when a play last week knows
 * the minute.
 */
export interface TitleFigures {
  plays: number;
  /** Episodes watched more than once, not the number of extra plays. */
  rewatched: number;
  /**
   * Of those plays, the ones entered by hand — counted over the same set, so
   * specials are excluded and a null episode counts only for a film. What a
   * whole-title undo would retract.
   */
  manualPlays: number;
  /**
   * Minutes of the seen set that carry a running time — each episode once,
   * however often it was played, and a film's own runtime. `untimed` is how
   * many seen rows had none, so the figure can say it is a floor.
   */
  watchedMin: number;
  untimed: number;
  firstWatchedAt: string | null;
  firstWatchedPrecision: WatchPrecision | null;
  /**
   * Not the same figure as `title.lastWatchedAt`, which is the maximum over
   * every row including season 0. This one excludes specials like the rest of
   * the block, so a special watched yesterday cannot drive a date standing
   * beside a play count that pretends specials do not exist.
   */
  lastWatchedAt: string | null;
  lastWatchedPrecision: WatchPrecision | null;
}

/** One play, as the feed and the twelve-month strip read it. */
export interface WatchMoment {
  id: string;
  /** Null for a film, whose events name no episode. */
  season: number | null;
  number: number | null;
  name: string | null;
  /**
   * Null when the viewer genuinely does not know. Read it with `precision`: a
   * coarse entry holds the first instant of the period it names.
   */
  watchedAt: string | null;
  precision: WatchPrecision;
  /** `plex-history`, `manual`, and whatever else comes to write here. */
  source: string;
  /** Not the first play of this episode, so the feed can say so. */
  rewatch: boolean;
}

/** How many events the detail route will send, newest first. */
export const ACTIVITY_LIMIT = 400;

/**
 * Where the run stands on TMDB's calendar, beside `title.status`. The dates
 * and `next` are null for a film; all three are null until the metadata
 * backfill has reached the title.
 */
export interface Airing {
  /** The most recent aired episode's date, `YYYY-MM-DD`. */
  lastAirDate: string | null;
  /** The episode TMDB expects next. Its date may be null while it is only announced. */
  next: { season: number; number: number; airDate: string | null } | null;
  /**
   * When these were last fetched. A refresh is a manual run today, so a reader
   * saying "next airs 12 Oct" has to be able to say how old that claim is.
   */
  fetchedAt: string | null;
}

/**
 * One film of the collection the title belongs to, as TMDB lists it. `title`
 * is set when the film is on record here, with the state the wall would give
 * it; null is a sibling never watched or added, which the page still draws.
 */
export interface CollectionPart {
  tmdbId: string;
  name: string;
  year: number | null;
  posterPath: string | null;
  title: { id: string; state: TitleState } | null;
}

export interface Collection {
  name: string;
  /** In release order, the undated last, the way the parts were stored. */
  parts: CollectionPart[];
}

export interface TitleDetail {
  title: TitleSummary;
  ids: ExternalIds;
  /**
   * The wide still the page opens on. Null often enough that the header has to
   * read without one — TMDB has a poster for nearly everything and a backdrop
   * for rather less.
   */
  backdropPath: string | null;
  /** TMDB's synopsis, as stored. Null for a title added before it was fetched. */
  overview: string | null;
  /** A film's running time in minutes. Null for a show, whose time is per episode, or a film TMDB has no figure for. */
  runtimeMin: number | null;
  /** A film's director and top-billed names. Null and empty for a show, whose credits are not stored. */
  director: string | null;
  cast: string[];
  /** The film series this belongs to, when TMDB groups it in one and the backfill has fetched it. */
  collection: Collection | null;
  airing: Airing;
  figures: TitleFigures;
  /**
   * What has happened to this title, as against what it adds up to — newest
   * first and capped at `ACTIVITY_LIMIT`.
   *
   * Capped because a title watched daily for a decade would otherwise put four
   * thousand rows on the wire to draw a twelve-month strip and five lines of
   * feed. How many there are in total is `figures.plays`, counted over exactly
   * the same set, so the feed can say "last 5 of 19" without this carrying
   * them all — and `figures.plays > recentActivity.length` is how a caller
   * knows it is holding a truncated list. Four hundred is about thirteen
   * months of daily watching, so a long enough binge does lose its older
   * months off a twelve-month strip drawn from this.
   */
  recentActivity: WatchMoment[];
  /** Ascending, season 0 first when it exists — the UI collapses it, not this. */
  seasons: SeasonGrid[];
}

/**
 * The title as a stranger may see it.
 *
 * Two redactions, both on the same line: what the owner wrote to themselves
 * goes, what happened stays. Intent is handled by `withoutIntent`; the rest is
 * the grid.
 *
 * A gap's reason is a fact about the run and the cell is coloured by it, so it
 * stays. The note is the owner's own prose about why — "lent the box set out",
 * "walked out halfway" — and the record being readable does not make the
 * commentary on it readable. Dropped on the way out rather than left out of the
 * query: one statement builds the grid, and a second one that differed only in
 * a column is how the two views start disagreeing about everything else.
 */
export function asStranger(detail: TitleDetail): TitleDetail {
  return {
    // Listed rather than spread: this is the function that decides what a
    // stranger may see, and a new field on `TitleDetail` should fail the build
    // here until someone has said so, not arrive on the wire by default.
    title: withoutIntent(detail.title),
    ids: detail.ids,
    backdropPath: detail.backdropPath,
    overview: detail.overview,
    runtimeMin: detail.runtimeMin,
    // Facts about the film, and a part's state is the record the wall already
    // shows a stranger.
    director: detail.director,
    cast: detail.cast,
    collection: detail.collection,
    // TMDB's calendar, not the owner's: nothing here was written by hand.
    airing: detail.airing,
    // Whole, `manualPlays` included. How much of the record was typed rather
    // than observed is already public: `recentActivity` carries each event's
    // source, and the wall's "added by hand" facet counts titles by it.
    figures: detail.figures,
    recentActivity: detail.recentActivity,
    seasons: detail.seasons.map((season) => ({
      season: season.season,
      episodes: season.episodes.map((episode) =>
        episode.gap === null || episode.gap.note === null
          ? episode
          : { ...episode, gap: { reason: episode.gap.reason, note: null } },
      ),
    })),
  };
}

interface IdentityRow extends Record<string, unknown> {
  tmdb_id: string | null;
  tvdb_id: string | null;
  imdb_id: string | null;
  backdrop_path: string | null;
  overview: string | null;
  runtime_min: number | null;
  director: string | null;
  top_cast: string[] | null;
  collection_id: number | null;
  collection_name: string | null;
  last_air_date: string | null;
  next_air_date: string | null;
  next_episode_season: number | null;
  next_episode_number: number | null;
  metadata_fetched_at: string | null;
  plays: number;
  rewatched: number;
  manual_plays: number;
  watched_min: number;
  untimed: number;
  first_watched_at: string | null;
  first_watched_precision: WatchPrecision | null;
  last_watched_at: string | null;
  last_watched_precision: WatchPrecision | null;
}

interface PartRow extends Record<string, unknown> {
  tmdb_id: string;
  name: string;
  year: number | null;
  poster_path: string | null;
  title_id: string | null;
  movie_seen: boolean | null;
}

interface ActivityRow extends Record<string, unknown> {
  id: string;
  season: number | null;
  number: number | null;
  name: string | null;
  watched_at: string | null;
  watched_precision: WatchPrecision;
  source: string;
  rewatch: boolean;
}

interface EpisodeRow extends Record<string, unknown> {
  id: string;
  season: number;
  number: number;
  name: string | null;
  air_date: string | null;
  runtime_min: number | null;
  tmdb_episode_id: string | null;
  overview: string | null;
  still_path: string | null;
  seen: boolean | null;
  play_count: number | null;
  first_watched_at: string | null;
  first_watched_precision: WatchPrecision | null;
  last_watched_at: string | null;
  last_watched_precision: WatchPrecision | null;
  manual_plays: number;
  gap_reason: 'skipped' | 'missing' | null;
  gap_note: string | null;
}

/**
 * One title and the grid the page is built around.
 *
 * Null when no title has that id, which the route turns into a 404. The summary
 * comes from `listTitles` narrowed to one row, so the card on the wall and the
 * header on this page cannot disagree.
 */
export async function titleDetail(db: Database, titleId: string): Promise<TitleDetail | null> {
  const [title] = await listTitles(db, { titleId, includeExcluded: true });
  if (!title) return null;

  // Its own statement rather than columns on the wall query: the ids and the
  // figure row are what this page adds to the summary, and putting them in
  // `listTitles` would carry them across every card that never reads them.
  const identity = (
    await db.execute<IdentityRow>(sql`
      select
        t.tmdb_id, t.tvdb_id, t.imdb_id, t.backdrop_path, t.overview, t.runtime_min,
        t.director, t.top_cast, t.collection_id, c.name as collection_name,
        t.last_air_date::text as last_air_date, t.next_air_date::text as next_air_date,
        t.next_episode_season, t.next_episode_number,
        to_json(t.metadata_fetched_at) as metadata_fetched_at,
        coalesce(f.plays, 0)::int as plays,
        coalesce(f.rewatched, 0)::int as rewatched,
        coalesce(m.manual_plays, 0)::int as manual_plays,
        coalesce(f.watched_min, 0)::int as watched_min,
        coalesce(f.untimed, 0)::int as untimed,
        -- to_json for the same reason listTitles uses it: a bare timestamptz
        -- arrives as a Date, and the row says it is text.
        to_json(f.first_watched_at) as first_watched_at,
        f.first_watched_precision,
        to_json(f.last_watched_at) as last_watched_at,
        f.last_watched_precision
      from title t
        left join (
          select
            ws.title_id,
            sum(ws.play_count) as plays,
            count(*) filter (where ws.play_count > 1) as rewatched,
            -- An episode's own runtime, or the title's for a film's one row.
            -- TMDB writes 0 for a runtime it does not know, and 0 is stored
            -- as given for an episode, so it reads as untimed here.
            sum(nullif(coalesce(ep.runtime_min, tt.runtime_min), 0)) filter (where ws.seen)
              as watched_min,
            count(*) filter (
              where ws.seen and nullif(coalesce(ep.runtime_min, tt.runtime_min), 0) is null
            ) as untimed,
            min(ws.first_watched_at) as first_watched_at,
            -- The precision belonging to that same boundary. Taking max() of
            -- the precision column instead would pair the earliest instant
            -- with some other event's confidence in it.
            (array_agg(ws.first_watched_precision order by ws.first_watched_at asc nulls last))[1]
              as first_watched_precision,
            max(ws.last_watched_at) as last_watched_at,
            (array_agg(ws.last_watched_precision order by ws.last_watched_at desc nulls last))[1]
              as last_watched_precision
          from watch_state ws
            left join episode ep on ep.id = ws.episode_id
            join title tt on tt.id = ws.title_id
          -- Narrowed here as well as outside, or this aggregates the whole
          -- library before the join throws all but one row away.
          where tt.id = ${titleId}
            -- Season 0 is dropped so this agrees with the seen fraction. A row
            -- with no episode counts only for a film: a show's title-level
            -- rows are Plex history that arrived without an episode number,
            -- and summing those beside the per-episode rows counts the same
            -- watching twice and invents a rewatch the grid cannot show.
            and (ep.season <> 0 or (ep.season is null and tt.kind = 'movie'))
          group by ws.title_id
        ) f on f.title_id = t.id
        left join (
          -- Events, not states: this counts what could be retracted, and two
          -- manual marks on one episode are two claims even though the grid
          -- shows one seen cell. The set is the one above, or a figure saying
          -- what an undo would remove would not match the plays beside it.
          select we.title_id, count(*) as manual_plays
          from watch_event we
            left join episode ep on ep.id = we.episode_id
            join title tt on tt.id = we.title_id
          where tt.id = ${titleId}
            and we.source = ${MANUAL_SOURCE}
            and (ep.season <> 0 or (ep.season is null and tt.kind = 'movie'))
          group by we.title_id
        ) m on m.title_id = t.id
        left join collection c on c.tmdb_id = t.collection_id
      where t.id = ${titleId}
    `)
  ).rows[0];

  const { rows } = await db.execute<EpisodeRow>(sql`
    select
      e.id, e.season, e.number, e.name, e.runtime_min, e.tmdb_episode_id,
      e.overview, e.still_path,
      -- A bare date would arrive as a Date at midnight in the process's zone,
      -- which in UTC is the day before. to_json gives it as YYYY-MM-DD.
      to_json(e.air_date) as air_date,
      w.seen, w.play_count,
      coalesce(m.manual_plays, 0)::int as manual_plays,
      to_json(w.first_watched_at) as first_watched_at, w.first_watched_precision,
      to_json(w.last_watched_at) as last_watched_at, w.last_watched_precision,
      g.reason as gap_reason, g.note as gap_note
    from episode e
      -- LEFT because an episode with no history is the whole point: it is the
      -- gap the grid exists to show.
      -- On the title as well, so the view is worked out for this title alone.
      left join watch_state w on w.episode_id = e.id and w.title_id = e.title_id
      -- LEFT again: most episodes have no comment, and saying nothing is the
      -- default rather than an omission.
      left join episode_gap g on g.episode_id = e.id
      -- What an undo of this one cell would retract. Counted per episode so
      -- the grid can offer the control only where there is something to take
      -- back, rather than on every watched cell.
      left join (
        select episode_id, count(*) as manual_plays
        from watch_event
        where title_id = ${titleId} and source = ${MANUAL_SOURCE} and episode_id is not null
        group by episode_id
      ) m on m.episode_id = e.id
    where e.title_id = ${titleId}
    order by e.season asc, e.number asc
  `);

  const activity = await activityRows(db, titleId, ACTIVITY_LIMIT, 0);

  // Only when there is one to ask about: a show, or a film TMDB groups in
  // nothing, makes no fifth statement. A part on record is found by its tmdb
  // id, and takes the state the wall gives a film — seen or not, off its one
  // watch_state row.
  const { rows: parts } =
    identity?.collection_id == null
      ? { rows: [] }
      : await db.execute<PartRow>(sql`
          select
            p.tmdb_id, p.name, p.year, p.poster_path,
            t.id as title_id, m.movie_seen
          from collection_part p
            left join title t on t.tmdb_id = p.tmdb_id and t.kind = 'movie'
            left join (
              select title_id, bool_or(seen) as movie_seen
              from watch_state where episode_id is null group by title_id
            ) m on m.title_id = t.id
          where p.collection_id = ${identity.collection_id}
          order by p.release_date asc nulls last, p.name asc
        `);

  const seasons = new Map<number, EpisodeCell[]>();
  for (const row of rows) {
    const cell: EpisodeCell = {
      id: row.id,
      number: row.number,
      name: row.name,
      airDate: row.air_date,
      runtimeMin: row.runtime_min,
      overview: row.overview,
      stillPath: row.still_path,
      // No `watch_state` row means nothing has ever been watched, which is not
      // the same as a row saying so — but it reads the same to the grid.
      seen: row.seen ?? false,
      playCount: row.play_count ?? 0,
      manualPlays: row.manual_plays,
      firstWatchedAt: row.first_watched_at,
      firstWatchedPrecision: row.first_watched_precision,
      lastWatchedAt: row.last_watched_at,
      lastWatchedPrecision: row.last_watched_precision,
      // The TMDB id, not the name or the date: an unannounced episode can
      // legitimately have neither — ONE PIECE S3E1 already has no air date —
      // while only a row TMDB has never returned lacks an id. Bleach's S17 is
      // the known case.
      unmatched: row.tmdb_episode_id === null,
      gap: row.gap_reason == null ? null : { reason: row.gap_reason, note: row.gap_note ?? null },
    };

    const existing = seasons.get(row.season);
    if (existing) existing.push(cell);
    else seasons.set(row.season, [cell]);
  }

  return {
    title,
    ids: {
      tmdb: identity?.tmdb_id ?? null,
      tvdb: identity?.tvdb_id ?? null,
      imdb: identity?.imdb_id ?? null,
    },
    backdropPath: identity?.backdrop_path ?? null,
    overview: identity?.overview ?? null,
    runtimeMin: identity?.runtime_min ?? null,
    director: identity?.director ?? null,
    cast: identity?.top_cast ?? [],
    collection:
      identity?.collection_id != null && identity.collection_name !== null
        ? {
            name: identity.collection_name,
            parts: parts.map((row) => ({
              tmdbId: row.tmdb_id,
              name: row.name,
              year: row.year,
              posterPath: row.poster_path,
              title:
                row.title_id === null
                  ? null
                  : {
                      id: row.title_id,
                      state: deriveState({
                        kind: 'movie',
                        episodeTotal: 0,
                        seenCount: 0,
                        movieSeen: row.movie_seen ?? false,
                      }),
                    },
            })),
          }
        : null,
    airing: {
      lastAirDate: identity?.last_air_date ?? null,
      // Numbered or nothing: a date alone is not an episode to point at.
      next:
        identity?.next_episode_season != null && identity.next_episode_number != null
          ? {
              season: identity.next_episode_season,
              number: identity.next_episode_number,
              airDate: identity.next_air_date ?? null,
            }
          : null,
      fetchedAt: identity?.metadata_fetched_at ?? null,
    },
    figures: {
      plays: identity?.plays ?? 0,
      rewatched: identity?.rewatched ?? 0,
      manualPlays: identity?.manual_plays ?? 0,
      watchedMin: identity?.watched_min ?? 0,
      untimed: identity?.untimed ?? 0,
      firstWatchedAt: identity?.first_watched_at ?? null,
      firstWatchedPrecision: identity?.first_watched_precision ?? null,
      lastWatchedAt: identity?.last_watched_at ?? null,
      lastWatchedPrecision: identity?.last_watched_precision ?? null,
    },
    recentActivity: activity.map(toMoment),
    seasons: [...seasons.entries()].map(([season, episodes]) => ({ season, episodes })),
  };
}

/**
 * The feed, newest first, one page at a time: `titleDetail` takes the first
 * `ACTIVITY_LIMIT` of it and the activity route the rest in pages, so the two
 * cannot disagree about which events the feed is made of.
 */
async function activityRows(
  db: Database,
  titleId: string,
  limit: number,
  offset: number,
): Promise<ActivityRow[]> {
  const { rows } = await db.execute<ActivityRow>(sql`
    select
      we.id, e.season, e.number, e.name,
      to_json(we.watched_at) as watched_at,
      we.watched_precision,
      we.source,
      -- Anything but the first play of this episode. Ranked over every event
      -- the WHERE kept, which is before the LIMIT trims, so the flag does not
      -- change with how many rows are asked for. A film's events all carry a
      -- null episode and Postgres groups those as one partition, which is
      -- right: the second viewing of a film is a rewatch.
      -- Nulls first here, where the boundaries elsewhere put them last: this
      -- asks which play came first, and an undated one is a remembered watch
      -- from before the record existed. At the front, every dated play after
      -- it is a rewatch, which is what it was. The id breaks the tie a bulk
      -- backfill creates by sharing one transaction's timestamp across every
      -- row it writes.
      row_number() over (
        partition by we.episode_id
        order by we.watched_at asc nulls first, we.ingested_at asc, we.id asc
      ) > 1 as rewatch
    from watch_event we
      left join episode e on e.id = we.episode_id
      join title t on t.id = we.title_id
      left join repeated_stop again on again.id = we.id and again.title_id = we.title_id
    where we.title_id = ${titleId}
      -- The same set the figures count, or the feed and the play total it is
      -- printed beside would be talking about different things.
      and (e.season <> 0 or (e.season is null and t.kind = 'movie'))
      -- Stopping is not watching. A play-grained source reports every stop,
      -- and play_count takes only the finished ones, so a feed carrying the
      -- rest would render "last 3 of 1". Nor is stopping twice watching twice.
      and we.completed
      and again.id is null
    order by we.watched_at desc nulls last, we.ingested_at desc, we.id desc
    limit ${limit} offset ${offset}
  `);
  return rows;
}

const toMoment = (row: ActivityRow): WatchMoment => ({
  id: row.id,
  season: row.season,
  number: row.number,
  name: row.name,
  watchedAt: row.watched_at,
  precision: row.watched_precision,
  source: row.source,
  rewatch: row.rewatch,
});

/**
 * One page of the feed past what the detail carries.
 *
 * Null when nothing is stored under the id; the summary is loaded first so the
 * route can refuse a stranger an excluded title the way the detail does. How
 * many there are in total is the detail's `figures.plays`, counted over the
 * same set, so this carries no count of its own.
 */
export async function titleActivity(
  db: Database,
  titleId: string,
  page: { offset: number; limit: number },
): Promise<{ title: TitleSummary; moments: WatchMoment[] } | null> {
  const [title] = await listTitles(db, { titleId, includeExcluded: true });
  if (!title) return null;
  const rows = await activityRows(db, titleId, page.limit, page.offset);
  return { title, moments: rows.map(toMoment) };
}
