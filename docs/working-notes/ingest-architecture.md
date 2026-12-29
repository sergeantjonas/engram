# Ingest architecture

**Status:** Design — agreed 2026-09-16, extended 2026-09-21 with the library
walk, the claim-grain rule, owner-only ingest and the measured Tautulli
payload, 2026-09-27 with where the nightly walk runs, 2026-09-29 with
what the slot's units had to work around, 2026-12-27 with the decision to
read the library from Engram instead, the walk by hand, the credits rule and
the watch over Tautulli, and 2026-12-29 with the rule for two stops of one
viewing. Owner-only ingest, the whole
Tautulli path, the walk's ingest route and its image and units are built
rather than planned, and the slot has walked nightly since 2026-09-29. Read
before changing ingest code.

## Sources

| Source | Gives | Why it is the right one |
|---|---|---|
| Sonarr / Radarr webhooks | library add + delete | Payload already carries `tvdbId`, `tmdbId`, `imdbId`. No resolution pass needed. Fires `SeriesAdd` before anything downloads, and `SeriesDelete` / `EpisodeFileDelete` on removal. |
| Tautulli webhook | live playback stops | Body is author-defined, so the payload contains exactly the fields wanted. Does not need Plex Pass, unlike Plex's own webhooks. |
| ~~Tautulli history pull~~ | ~~nightly reconcile~~ | Dropped 2026-09-21. The library walk took this job and does it better — see below. |
| Plex history dump | one-time backfill | Already captured — see [plex-api-findings.md](plex-api-findings.md). |
| Plex library walk | one-time backfill, then reconcile | The deeper record. Reaches 2019 where the history log stops at Oct 2025, and carries external ids inline. Added 2026-09-21. |
| The viewer, by hand | claims about media that was never here | The only source for a show watched before this server existed, or never on it at all. Undated by nature. |

## Claim grain and precedence

Six sources now describe the same viewing, so the question stops being "which
source is right" and becomes "what does a row mean". A `watch_event` is not a
play. It is **one source's claim about one episode**, and sources differ in how
finely they can make one:

| Grain | Sources | A row means |
|---|---|---|
| Play-grained | Plex history, Tautulli | This episode was played, at this instant. Two rows are two viewings, unless Tautulli reported one viewing's end twice: see below. |
| Episode-grained | Plex library walk | This episode has been watched, most recently then. One row per episode however often it was played. |
| Claim-grained | The viewer, by hand | This episode has been watched. No date, and possibly no file. |

Nothing is deduplicated at ingest and nothing supersedes anything. Every source
keeps writing its own claims under its own `(source, source_event_id)`, the
append-only rule holds, and reconciliation happens in the projection — which is
the whole reason `watch_state` is a view. A manual mark from before the walk
and a dated claim from the walk are both true: the viewer really did assert it,
and Plex really does know when.

`watch_state` already collapses correctly on everything except its count and
its dates. It
groups by `(title_id, episode_id)`, `min`/`max(watched_at)` ignore the undated
claims, and `array_agg(… ORDER BY watched_at)` sorts nulls last, so both
precisions already resolve to the dated claim on their own. But `play_count` is
`count(*)`, which counts claims. It is already wrong today: the eight Stranger
Things S5 episodes carrying a manual mark *and* a history row read as two plays
of a single viewing, while Bleach S17E47's genuine rewatch (2026-09-05 and
2026-09-12, two history rows) reads as two for the right reason. The library
walk turns every such collision into three.

So `play_count` counts completed play-grained rows only, floored at one once something finished so an episode
known solely from a manual mark still reads as watched once. `seen` stays
`bool_or(completed)` and needs no change.

Built 2026-09-21, ahead of the walk that exposes it, and with one addition the
plan above did not have: `watch_event.plays`. An episode-grained source counts
rather than enumerates, so its row carries its own total and the view takes
`greatest(completed play-grained rows, max(plays), one if anything completed)`
— the larger wins because the two describe the same viewing from different
angles. Null everywhere else: a
play-grained row is one play by definition and a mark by hand asserts only that
something was seen.

Measured against the live record on the day: Stranger Things dropped from 50
claims to 42 viewings, because its eight S5 episodes each carried a manual mark
*and* a history row; Bleach S17E45 and S17E47, two genuine rewatches with two
history rows apiece, still read as two.

**Two finished stops can be one viewing.** Tautulli reported the end of
Cyberpunk S1E3 at 23:15:39 and again at 23:15:46 on 2026-10-22, and stopping
at the credits to finish later gives two as well. Seeing something again takes
about its whole runtime, so a finished stop from Tautulli less than half the
runtime after the one before belongs to the same viewing: the episode's own
runtime, the title's where it has none, ten minutes where neither is known.
The view `repeated_stop` names those rows, and the play count, a title's feed
and the calendar leave them out. The rows themselves stay, and the export
still has them. Settled 2026-12-29.

What it costs, whole reads before and after, the median on made-up data with
1,100 events, about today's record, and with 20,000:

| Read | 1,100 | 20,000 |
|---|---|---|
| The wall | 3.9 → 4.6 ms | 14 → 20 ms |
| A title | 3.8 → 3.6 ms | 17 → 5 ms |
| The calendar | 7.2 → 8.6 ms | 39 → 51 ms |
| Next up | 7.5 → 5.6 ms | 20 → 23 ms |

The rule alone would have doubled most of them, since `watch_state` was
derived again for every join. The wall and next up now derive it once, and a
join on it for one title names the title beside the episode, or it is derived
for the whole library.

**Two sources feed `library_presence`, and neither is a watch.** Sonarr and
Radarr know what is on disk; the Plex library walk knows what Plex can see.
Neither knows what was viewed, and nothing about presence may ever be inferred
from a watch or the reverse — Bleach is the standing proof, with 416 episodes
claimed by hand against 8 on disk. Radarr belongs in the table above alongside
Sonarr for the same reason it always did.

The walk was the first thing to write that table at all, on 2026-09-21: 81
rows where there had been none, so `onDisk` stopped being null everywhere and
the *Not on disk* facet stopped matching nothing. It also does the half a
webhook structurally cannot. A webhook reports events, so silence is
ambiguous; a walk sees the whole library at once, so a title that was present
and is not in this walk has gone, and gets `present = false` with a
`removed_at`. That sweep is scoped to rows whose `source` is the walk's own,
because Plex not seeing a file says nothing about what Sonarr knows.

## Host topology

The media stack (Plex, Sonarr, Radarr, Tautulli) runs on a Bytesized slot.
Engram runs on a separate netcup VPS, deliberately: an app built to outlive
deleted media should not share a lifecycle with the host doing the deleting.

Measured 2026-09-16, from outside the Bytesized box:

- Direct inbound to the slot works. Plex answers on port 6066 (not 32400) at
  both the shared host IP and `enyo.bysh.me`, ~110ms. Bytesized does not filter
  inbound on the ports it assigns.
- Plex's own relay times out, so it is a fallback that would not save us if
  direct access were ever blocked.
- The slot also exposes a plaintext `http://` route on the same port, which is
  why connection ranking scores plaintext last — the Plex token is account-wide
  and must never travel in the clear.

Outbound from Bytesized is not directly testable without running something on
the box, but Sonarr's indexer traffic and Plex's own plex.tv registration prove
outbound HTTPS is open. Engram should still listen on 443 behind a TLS proxy
rather than a custom port, so no egress filter can matter.

**Answered 2026-09-21: Tautulli got a dedicated port.** It answers on
`http://enyo.bysh.me:14568/tautulli` and at the shared host IP, not behind a
reverse proxy with its own auth, so netcup can reach its API for the nightly
reconcile. The guess above was right. The box also proxies it at
`https://tautulli.vyoh.gg/tautulli`, encrypted all the way to the slot, which
is the address Engram asks for its status. Port 8181, which this note named until
2026-12-27, answers with a Tautulli too, but it is not ours.

One setting came with that answer: `/api/v2` replies `API not enabled`. That
blocks a pull and `get_activity`, and nothing else — a webhook is Tautulli
posting outward and needs no API of its own.

`/` redirects to `/welcome` on this install even though it is set up, which
is worth writing down only because it was briefly read as evidence that it
was not. `/home` serves the dashboard; the redirect says nothing about
configuration.

The third is a decision rather than a step: **port 14568 is plaintext, with no
TLS listener on it.** The Plex token is already kept off the wire for this
reason, and a Tautulli API key is the same kind of secret — it reads the
entire watch history of everyone on the server. Sending it from netcup to
Bytesized in the clear crosses the public internet. Either the reconcile
reaches Tautulli over something encrypted, or it does not use an API key at
all and lives on the webhook plus the Plex library walk, which is already
built and already the deeper record.

## Webhooks are an optimization, not the source of truth

Plex does not reliably emit a clean playback-stop: app killed, network drop,
server restart. A push-only design loses episodes silently, which is the worst
possible failure for an app whose only job is remembering.

So: the webhook gives freshness and the nightly reconcile gives correctness.
Idempotency on `(source, source_event_id)` makes re-running the reconcile
free, so there is no reason not to.

**What the reconcile is changed on 2026-09-21.** It was Tautulli's
`get_history`; it is the Plex library walk. The walk reaches 2019 where
Tautulli can only know what it has watched since it was installed, it carries
external ids inline, and it was already built. Keeping a second pull beside it
would mean issuing a Tautulli API key — a secret that reads the whole
server's viewing — and sending it over a port with no TLS on it. The job was
already done by something that needs no key at all.

**For plays that changes once the container on the slot goes.** The nightly
walk will then read the library without the owner's plays (§ Where the walk
runs), and a walk by hand is their reconcile. So something has to say when one
is due: § When plays may be missing.

**Tautulli keeps the webhook, and earns it.** Four things the walk cannot
give, none of which are about being authoritative:

- **Latency.** The walk is a nightly poll. A webhook is seconds, which is the
  difference between a record and a log you check on.
- **Grain.** The walk writes one row per episode carrying a `viewCount` and
  the most recent date, so every rewatch but the last is a number rather than
  a moment. Tautulli reports each play with its own instant.
- **Progress.** `view_offset` and percent complete, which is what
  `watch_event.completed` is supposed to be decided from. The walk sees only
  Plex's binary watched flag.
- **Who and where.** `{user_id}` is what the owner allowlist filters on for a
  source that is not owner-scoped by construction, and `player` / `platform`
  are columns this is the first source to fill.

It also needs no key from us: Tautulli posts to Engram and `WEBHOOK_SECRET`
authenticates it, so nothing of ours travels over 14568 at all.

**"Now watching" comes from Tautulli after all.** Plex answers
`/status/sessions` directly — current sessions with user, player, platform
and view offset, verified 2026-09-21 — which first read as a reason to leave
Tautulli out of it. Reversed 2026-09-25: it answers only to a token on the
box, and the only token that reads it is the owner's account token, which
administers the whole server and the plex.tv account. Tautulli's webhook
already reaches Engram under `WEBHOOK_SECRET`, so turning on its other
playback triggers costs no secret at all. Reasoning and the model in
[now-watching.md](now-watching.md).

## Where the walk runs

On Bytesized, beside Plex. Decided 2026-09-27. The walk needs the same
owner's account token that "Now watching" refused to put on netcup, and it is
refused here for the same reason: netcup faces the
internet and hosts a second tenant, and a compromise of either would hand
over the whole server and the plex.tv account. There is no narrower token to
issue instead — the server-scoped `accessToken` for an owned server is that
same string, and another account's token sees its own watched state, not the
owner's.

So the walk goes to the one machine that already holds the token: Tautulli's
config on the slot carries one, readable by the slot's own user, so a token
file beside it exposes nothing new. The slot gives each user a rootless
Docker daemon, and the walk runs in a container on it. Bytesized's terms reserve anything not
installed by default for staff authorization, which was asked for and given
on 2026-09-27 for exactly this: one small nightly container reading the
owner's own library. Since 2026-10-10 it lists every show's episodes, not
only those of shows with a play, so that Engram knows every episode on disk
([episode-alerts.md](episode-alerts.md) § Chunk 3): one request per show,
53 that day.

- **The push authenticates on `INGEST_SECRET`, not `WEBHOOK_SECRET`.** Both
  live on the same slot, but they can be rotated apart. Either one, lost,
  forges history rows and reads nothing. An SSH key into netcup would have
  been less to build and would be a shell on netcup if lost.
- **The route writes and does not fetch.** `POST /ingest/plex-library` runs
  the same planner and writer as `import:library`, including its refusal of a
  dump that does not account for every item it counted. It also refuses a
  walk of any server but `PLEX_SERVER_ID`: the token reaches every server
  shared with the account, and a walk of one of those would fill the wall
  with somebody else's library and sweep this one as gone. The TMDB backfills
  that fill a new title's grid and art stay on netcup, on a timer after the
  walk; a title Sonarr creates is filled at once, after its webhook is
  answered ([episode-alerts.md](episode-alerts.md) § Chunk 1).
- **Weighed and not taken:** the owner's laptop, which already holds the
  token and runs only when awake.

**Decided 2026-12-27: Engram reads the library itself, and this container
goes.** It will use a second Plex account that only gets the libraries shared,
so no token that opens the plex.tv account is needed for a list of files. That
account cannot see the owner's plays: those stay with Tautulli, and a walk by
hand from the laptop brings back what an outage lost. The account passed its
trial the same day ([plex-api-findings.md](plex-api-findings.md) § What an
account that is not the owner's sees). The slot keeps walking until Engram
does.

Since the same day the walk in this repository holds itself to three rules,
because it can now run with another account's token. The slot gets them with
its next image:

- **Only the libraries it names,** `LIBRARIES` in
  [plex-client.mjs](../../tools/plex-client.mjs): 1 for series, 2 for films. A
  library that is not shared with the account would otherwise read as deleted.
  One that is missing fails the walk. A new library is left out, and the log
  says so, until it is added there.
- **Only the owner's walk is posted.** plex.tv says whether the account owns
  the server. The API stores every play in a walk as the owner's and cannot
  see whose token made it.
- **Plex only over https,** whether the walk goes to a file or to Engram.

A walk by an account that does not own the server is written as
`shared-library-…`, because `import:library` takes the newest `plex-library-…`
file by itself.

**The walk by hand** is `pnpm walk` on the laptop: the same walk with the
owner's token, posted to production. Its settings are in `.env.walk`
(`.env.example` says which), and it fails when they are missing. It is what
brings back plays whose stop never arrived, for as long as the title is still
in Plex.

Between 2026-09-21 and 2026-12-27 only the walk knew 12 of the 25 titles and
episodes that were finished, checked against Tautulli's own history:

- 9 fall in the outage of 2026-11-03 to 2026-12-24, when Tautulli had lost Plex.
- 1, of 2026-10-18, was stopped at 18:42 while the box was down, from 05:37 to
  21:35 that day. Tautulli has it, and its post reached nobody.
- 2, of 2026-09-21 and 2026-09-26, are not in Tautulli's history as finished, so
  they were probably marked as watched in Plex by hand.

So no stop is known to be lost while both ends were up.

Measured on the slot 2026-09-27, before any of it was built:

- **A container cannot see the host's loopback.** Plex answers
  `127.0.0.1:6066/identity` to the slot's shell and to no container, under
  the default network or `--network host` — rootless Docker's host network is
  its own namespace, not the host's. So the walk reaches Plex the way it does
  from anywhere else: plex.tv lists the server's connections and the walk
  takes the HTTPS one. A container reaches that address, over HTTP and HTTPS
  alike.
- **A systemd user timer schedules it.** The user has lingering on, so the
  timer fires while nobody is logged in, and the slot's crontab is never
  edited.
- **The slot's own Node is 18**, older than this repository runs on — one
  more reason the walk ships as an image rather than as scripts.

And on 2026-09-29, while writing the units:

- **Only an interactive shell finds Docker.** The rootless daemon listens on
  `~/.docker/run/docker.sock`, started by Bytesized's own setup rather than by
  the user's systemd, and `.bashrc` exports `DOCKER_HOST` for interactive
  shells alone. A unit or a non-interactive `ssh` has to name the socket.
- **That same `.bashrc` hides the user manager.** It points `XDG_RUNTIME_DIR`
  at the socket's directory, so `systemctl --user` from an interactive shell
  cannot find its bus; prefix it with `XDG_RUNTIME_DIR=/run/user/$(id -u)`.
  Over non-interactive `ssh` it works as it is.
- **The user journal keeps nothing** ("No journal files were found"), so the
  walk's output goes to `~/.local/state/engram/walker.log`, appended per run.
- systemd is 249 and takes a timezone in `OnCalendar`, and the rootless
  daemon (24.0.2) runs a container read-only, with every capability dropped
  and `--init`. A real walk under those flags, run from the laptop, arrived
  whole, and the slot's first walk under them ran on 2026-09-29.

## When plays may be missing

Tautulli says a stop once and never again. Built 2026-12-27: Engram notices when
one may have been lost, and asks for `pnpm walk`. The outage of 2026-11-03 went
unnoticed for seven weeks.

The API process asks `TAUTULLI_STATUS_URL` (`settings.ts`) every five minutes, at
once after a start. That is Tautulli's `/server_status`, which takes no key and answers
`{"result": "success", "connected": true}`. An outage is one of four, in
[outage.ts](../../apps/api/src/alerts/outage.ts):

| Reason | When |
|---|---|
| `plex-lost` | three checks in a row say Tautulli has no Plex |
| `tautulli-down` | three in a row get no answer, or one that is not Tautulli's |
| `engram-away` | the last check was over 15 minutes ago, so nobody was here to hear a stop |
| `stop-lost` | a stop arrived and storing it failed |

- **It is a row in `play_outage`** until a walk is posted that began after its
  end. A walk while it lasts does not settle it. Only `POST /ingest/plex-library` does, since
  only the owner's walk is posted there.
- **Two messages, straight to the notify hub:** one when Tautulli's outage
  starts, and one when any outage is over, which asks for the walk and comes
  again every day until it has arrived. They are not rows in `alert`, because
  one there needs a title. The key of the last message is on the outage, so a
  check does not repeat it.
- **A refused token is a message of its own.** Tautulli's *Tautulli Plex Token
  Expired* trigger arrives as `tokenexpired` and says that plex.tv refuses the
  token, not that Tautulli has lost the server. Turned on 2026-12-27, with the
  body that Server Down has: `token`, `action` and `unixtime`. It has not fired
  yet.
- **What it does not see:** something marked as watched in Plex by hand, which is
  no playback; a Tautulli that has Plex but whose webhook is off or refused; a
  stop that cannot be planned, such as one of a title without a tvdb id; and a
  gap too short to count, which is any deploy, or an outage of Tautulli of less
  than three checks. The next walk by hand brings those in as well.

**Tried on production on 2026-12-27,** by stopping Tautulli. The first failed
check was at 16:13:30 and the third at 16:23:30, when the outage was recorded
and its message sent. Tautulli was back by 16:25, which the check of 16:28:30
saw. A walk at 16:25:53 did not settle the outage, and one at 16:29:48 did. The
hub posts about a minute after it takes a message, because it waits for a burst
to end. `plex-lost` has not been seen for real: its trial would have to stop
Plex, since Tautulli saves no address where it finds no server.

## Whose history this is

The Plex server is shared with other people. Engram is a record of one person's
viewing, and a housemate's plays landing in it would be wrong twice over: the
statistics stop describing anyone, and the app starts keeping a log of what
somebody else watched without being asked.

The backfill is safe by accident of the endpoint — Plex's history is scoped to
the calling token's account, verified 2026-09-17 in
[plex-api-findings.md](plex-api-findings.md). Nothing else is. Tautulli fires a
webhook for every play on the server and identifies the viewer with `{user_id}`;
Sonarr and Radarr are not per-user at all, though they only ever write what is
on disk: `library_presence`, and for Sonarr `library_event` per episode.

So the ingest boundary filters on an allowlist of account ids from config,
defaulting to the owner's, and a play by anyone else is **dropped rather than
stored**. Storing it and filtering on read would leave the record on disk, which
is the part that needed consent. `watch_event.account_id` already exists to keep
the owner's own Plex Home profiles separable later.

Built 2026-09-21 as `PLEX_ACCOUNT_IDS`, enforced in `planImport` before a row
is parsed rather than before it is written — the cheapest way not to keep a
log of someone else's viewing is never to build the row. Three properties are
worth stating because each was a decision:

- **A row with no account is not the owner's.** It cannot be shown to belong
  to the one person this record is about, so it is not kept. `accountID: 0` is
  a real id and is distinguished from absent. The library walk is the one
  exemption: it reads the calling token's own view of the library, and it
  stores a null account because there is no per-item account to record rather
  than because one was missing. Its gate is therefore before the post: only
  the account that owns the server may send one (`serverToPost`).
- **A foreign play is counted, not dropped.** The importer treats a dropped
  row as a failure and exits non-zero; a housemate watching something is not a
  defect in the dump, and every import of a shared server's history would
  otherwise report one.
- **The default is the owner, never everyone.** Unset means `1`, which is the
  server owner on every Plex install, and an allowlist that parses to nobody
  is refused as the typo it is.

It changes nothing about what is stored today: all 86 history rows are
account 1, verified again on the day. It is there for Tautulli, which fires
for every viewer on the server.

## Tautulli specifics

**The shared secret travels as a `token` key in the payload.** Not because
the agent cannot send a header — it can, there is a JSON Headers field
beside the JSON Data one — but because a body is the better place for it.
The query string, the third option, is the worst: nginx writes it to its
access log in full and Fastify repeats it in its own request log, leaving
the secret at rest in two files. A header and a body are both absent from
those logs, and the body keeps the whole configuration in one field.

The receiver strips `token` before it logs the payload, which is the part
that would otherwise undo the choice, and it accepts a header too — Sonarr
and Radarr are next through here and may prefer one.

Recorded because it was first written down wrong: the note claimed the agent
had no header field at all, inferred from a report that none was visible
under the trigger rather than from looking at the agent's own settings.
Where a thing is in a UI and whether it exists are different questions.

The webhook body is authored by hand in the notification agent, using
Tautulli's parameter substitution. Fields worth requesting: `{media_type}`,
`{title}`, `{show_name}`, `{episode_name}`, `{season_num}`, `{episode_num}`,
`{year}`, `{themoviedb_id}`, `{thetvdb_id}`, `{imdb_id}`, `{guid}`,
`{rating_key}`, `{grandparent_rating_key}`, `{duration_sec}`, `{view_offset}`,
`{progress_percent}`, `{user_id}`, `{player}`, `{platform}`, `{unixtime}`, and
for Now watching `{action}`, `{session_key}`, `{user_streams}` and
`{remaining_duration_sec}` ([now-watching.md](now-watching.md)).

**Measured 2026-09-21** against the live install, one real episode and one
real film, and the answer is the good one: **every external id populates for
both kinds.** Nothing needs a resolution pass.

| | film | episode |
|---|---|---|
| `themoviedb_id` | 1311031 | 205715 |
| `thetvdb_id` | 357931 | 417909 |
| `imdb_id` | tt32820897 | tt13159924 |
| `empty` | `show_name`, `grandparent_rating_key` | *nothing* |

For an episode the ids are the **show's**, not the episode's, which is
exactly what `titleKey()` takes. Both matched what the library walk had
already stored, so the webhook and the walk agree on identity.

Four things the documented parameter list does not tell you, each of which a
parser written from it would have got wrong:

- **`season_num` and `episode_num` are `"0"` on a film, not empty.** A
  parser testing for presence mints a phantom S0E0 for every movie. Gate on
  `media_type`, never on whether a field arrived.
- **`episode_name` on a film is the film's title.** Only `show_name` is
  empty, so "has an episode name" does not mean "is an episode".
- **The units differ inside one payload.** `view_offset` is milliseconds,
  `duration_sec` is seconds — 502000 against 9301 for a film stopped 8:22
  into 2:35:01, which `progress_percent: 5` confirms. Dividing one by the
  other without converting is out by a thousand.
- **Everything is a string.** Tautulli substitutes into a JSON template, so
  `"season_num": "1"`, never `1`.

**And the one that would have failed silently: `{user_id}` is not the
account id the history endpoint uses.** Tautulli reported `7597797` for the
owner; the server's own `/accounts` calls the owner `1` and gives its two
shared users `49291007` and `181142893`. `PLEX_ACCOUNT_IDS=1` is right for
the backfill and would reject every webhook event.

Settled 2026-09-21 with a second list rather than a shared one:
`TAUTULLI_USER_IDS`, holding Tautulli's ids and named for it. One list
carrying both namespaces would work, and then fail the first time somebody
put a Plex account id in it to exclude a housemate and nothing happened.
Empty allows nobody — a write path cannot be opened by omission — and the
check runs before the payload is logged, because a log line is a record of
what somebody watched just as much as a row is.

Use the **Playback Stop** trigger, not **Watched**. Watched fires mid-playback at
the threshold and loses the true final offset.

**A stop is stored whether or not it finished.** Playback Stop fires on every
stop, including the 18 second sample that happened to be the first real
payload this received. Those are kept rather than dropped: a partial play is a
fact like any other, `view_offset_sec` and `percent_complete` are columns the
nightly walk can never fill, and `watch_state.seen` is `bool_or(completed)`, so
nothing partial reads as watched.

Everything else in `watch_state` takes the same filter, and each for a reason
found by asking what the column would say otherwise. `play_count` counts rows
for this source, so one episode watched across three sittings would have read
as three plays. `first_watched_at` and `last_watched_at` would have moved to
the day of a two-minute sample, which is worse than it sounds: the wall's
ordering, the title header and the next-up band all read them, so a title
glanced at would sort and date as watched today while the episode under it
still read unseen. A null
boundary pairs with `unknown` precision, the same rule
`watch_event_precision_date` holds the events themselves to.

`completed` is decided at **90%**, which is Plex's own default rather than a
figure of our own. The walk reports Plex's binary watched flag, so any other
threshold would have the two sources disagree about the same play by
construction, and the disagreement would read as a bug in whichever was
consulted second. The percentage is measured from `view_offset` over
`duration_sec` rather than taken from `{progress_percent}`, which Tautulli
rounds to whole percent: the 18 second stop reports `0`, and a stored
percentage claiming a play never started is the one value that column must not
hold. A stop from the credits on counts as well, whatever the percentage: see
[Completion](#completion).

On backfill via `cmd=get_history`: rows do *not* reliably carry external ids, so
the same resolve-via-metadata pass as the Plex dump applies. `reference_id`
groups rows belonging to one continuous watch (paused Tuesday, finished
Thursday) and is the natural dedupe key rather than `id`. `grouping=1` makes
Tautulli collapse them server-side.

**The playback triggers, measured 2026-09-25** against the live install, one
episode started, paused, resumed and stopped a minute in: `{action}` arrived
as `play`, `pause`, `resume` and `stop`, the source's own spelling, and every
body read as a live event, so `{session_key}` and `{user_id}` are there on
each. `{user_streams}` read as no other session live on all four, which is
what the source says for one session: counted on anything but a stop. The
stop 1.6% in was recorded, `completed` false, so it is on the record and in
no feed of what was watched. The Intro and Credits markers have fired since,
once per episode where the marker starts (7 credits and 6 intros in the log on
2026-12-27). Error and Server Down had not fired yet; see [now-watching.md](now-watching.md).

## Legacy GUIDs carry the episode number

A legacy agent guid is `com.plexapp.agents.thetvdb://81189/1/1?lang=en`, where
the trailing `/1/1` is season and episode. `parseGuid` deliberately drops it,
because for modern libraries the episode number arrives as a separate field.

For a library scanned by an old agent, that suffix may be the only carrier of
season and episode. Decide before ingest whether such libraries exist here; if
they do, the parser needs an accessor for it rather than discarding it.

## Completion

Compute it from `percent_complete` rather than trusting any source's
`watched_status`, so the threshold is consistent across sources. Store both the
raw percentage and the derived boolean: queries stay simple and the threshold
stays re-derivable, except for a play that its credits finished.

Plex uses 90% or the start of the first credits, whichever comes first, and
Tautulli defaults lower. So a stop counts as finished at 90%, or from the point
where Tautulli said the credits started. Decided 2026-12-27, because the owner's
plays will no longer be corrected by a walk every night.

- **It is a small correction.** Of 76 titles with a credits marker, 9 have it
  before 90%, the earliest at 85% ([plex-api-findings.md](plex-api-findings.md)
  § Where the credits start). No stop between 2026-09-21 and 2026-12-27 fell in
  that gap.
- **Tautulli sends the marker's own start** as the offset of its credits
  trigger (`on_credits` in its `activity_handler.py`, read 2026-12-27), and the
  log line of a play names it as `creditsAtMs`.
- **The start is kept in memory,** on the live session and for that episode
  alone. After a restart, or once another session was heard from while this one
  was paused for over an hour, nothing is known of it and 90% decides. That is
  the direction that marks nothing watched.
- **`percent_complete` stays what was measured,** so a finished play below 90%
  is one that stopped in the credits.

## Enrichment

TMDB, free API key, cached locally. Rate-limited queue rather than inline calls.
Cache the title-to-id mapping keyed by show, so the lookup is paid once per
series rather than once per episode.

## Normalizer fallback order

1. External id present in the payload → direct hit
2. Parse `guid`, handling both modern and legacy agent shapes
3. TMDB search on title + year
4. Ambiguous → `needs_review` queue, resolved in the UI

Step 4 is the one that usually gets skipped. Matching does not need to be
perfect; it needs to be correctable.
