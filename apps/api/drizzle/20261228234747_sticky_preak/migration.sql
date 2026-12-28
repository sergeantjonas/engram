DROP VIEW "watch_state";--> statement-breakpoint
CREATE VIEW "repeated_stop" AS (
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
);--> statement-breakpoint
CREATE VIEW "watch_state" AS (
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
);