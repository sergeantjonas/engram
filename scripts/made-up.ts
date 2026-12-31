import type { Page } from '@playwright/test';
import type { History, HistoryPlay } from '../apps/web/src/api/history.ts';
import type {
  EpisodeCell,
  NextUp,
  TitleDetail,
  TitleSummary,
  WatchMoment,
} from '../apps/web/src/api/titles.ts';
import { type Art, type LettersName, poster, type SceneName, wide } from './made-up-art.ts';
import type { Answers, Shot, StoryShot } from './pictures.ts';

// What the pictures in portfolio/ show. All of it is made up: no film or series here exists, their
// posters are drawn in made-up-art.ts, and nobody watched any of it.

/** The time in the pictures. */
export const NOW = '2026-12-30T21:30:00+01:00';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const now = Date.parse(NOW);

/** Always the same number from 0 to 1 for the same input. */
const chance = (seed: number) => {
  const value = Math.sin(seed * 91.7 + 4.3) * 24634.6345;
  return value - Math.floor(value);
};

const PALETTES = {
  night: ['#12203f', '#3f6fb0', '#f2b64c', '#f6ead0'],
  wine: ['#3a0f22', '#b8324a', '#ffc58a', '#ffe9d1'],
  sea: ['#0b3638', '#2f8f86', '#f3dfa8', '#f5efdf'],
  violet: ['#26184f', '#7d4fc9', '#ffa9d6', '#ffe7f5'],
  amber: ['#3d230c', '#b4691c', '#ffd873', '#fff1cf'],
  moss: ['#12301f', '#4d8f3d', '#d7ea7c', '#f1f7da'],
  rose: ['#4a1238', '#d1528c', '#ffd2a6', '#ffeede'],
  ice: ['#123044', '#5aa6cf', '#e9f7ff', '#f2fbff'],
  brick: ['#411710', '#cf5230', '#ffe0ad', '#fff0dc'],
  paper: ['#e9dfc8', '#c8794a', '#24474f', '#1d2b30'],
  mint: ['#d8eadc', '#5c9c86', '#a8402f', '#17332c'],
  coal: ['#17181c', '#5b606b', '#f05a3c', '#f1f1ee'],
} as const satisfies Record<string, Art['palette']>;

type MadeUp = {
  name: string;
  year: number;
  art: [SceneName, LettersName, keyof typeof PALETTES];
  /** How many days ago the last play was, or null when there is none. */
  last: number | null;
  /** The episodes of each season. A film has none. */
  seasons?: number[];
  /** How many episodes from the first one are seen. All of them without it. */
  seen?: number;
  /** The days from one evening with it to the next. */
  pace?: number;
  /** Minutes of an episode, or of the film. */
  runs: number;
  status?: string;
  next?: string;
  /** The files are not on the disk any more. */
  gone?: true;
  gap?: true;
  want?: true;
};

const LIBRARY: MadeUp[] = [
  {
    name: 'Tin Weather',
    year: 2024,
    art: ['rain', 'narrow', 'night'],
    last: 1,
    seasons: [8, 8, 10],
    seen: 21,
    pace: 5,
    runs: 52,
    status: 'Returning Series',
    next: '2027-01-03',
    gap: true,
  },
  {
    name: 'The Fog Inspector',
    year: 2025,
    art: ['lighthouse', 'book', 'sea'],
    last: 2,
    seasons: [6, 6],
    seen: 9,
    pace: 4,
    runs: 47,
    status: 'Returning Series',
  },
  { name: 'Paper Comets', year: 2025, art: ['comets', 'round', 'violet'], last: 3, runs: 118 },
  {
    name: 'Low Orbit Bakery',
    year: 2026,
    art: ['orbits', 'round', 'rose'],
    last: 4,
    seasons: [10],
    seen: 6,
    pace: 6,
    runs: 28,
    status: 'Returning Series',
    next: '2027-01-06',
  },
  {
    name: 'Marrow Hill',
    year: 2021,
    art: ['hills', 'carved', 'moss'],
    last: 6,
    seasons: [8, 8, 8, 8, 8],
    pace: 3,
    runs: 55,
    status: 'Ended',
    gone: true,
  },
  {
    name: 'Seventeen Umbrellas',
    year: 2023,
    art: ['umbrellas', 'plain', 'paper'],
    last: 8,
    runs: 104,
  },
  {
    name: 'Undertow Radio',
    year: 2026,
    art: ['waves', 'narrow', 'brick'],
    last: 9,
    seasons: [8],
    seen: 5,
    pace: 7,
    runs: 44,
    status: 'Returning Series',
  },
  {
    name: 'Moth Season',
    year: 2022,
    art: ['moth', 'book', 'amber'],
    last: 12,
    seasons: [6, 6, 6, 6],
    pace: 4,
    runs: 50,
    status: 'Ended',
  },
  {
    name: 'Night Ferry to Ostrava',
    year: 2020,
    art: ['sunset', 'typed', 'ice'],
    last: 15,
    runs: 131,
    gone: true,
  },
  {
    name: 'Small Hours Ltd.',
    year: 2024,
    art: ['city', 'plain', 'coal'],
    last: 18,
    seasons: [10, 10],
    seen: 17,
    pace: 5,
    runs: 24,
    status: 'Returning Series',
    gap: true,
  },
  {
    name: 'Nine Lanterns',
    year: 2025,
    art: ['lanterns', 'carved', 'wine'],
    last: 21,
    seasons: [9],
    pace: 4,
    runs: 58,
    status: 'Ended',
  },
  { name: 'The Kite Ledger', year: 2018, art: ['kites', 'book', 'mint'], last: 25, runs: 97 },
  {
    name: 'Harbour Eleven',
    year: 2026,
    art: ['road', 'narrow', 'amber'],
    last: 29,
    seasons: [8],
    pace: 6,
    runs: 49,
    status: 'Returning Series',
  },
  {
    name: 'Parallel Gardens',
    year: 2023,
    art: ['orchard', 'round', 'mint'],
    last: 34,
    seasons: [7, 7, 7],
    pace: 5,
    runs: 41,
    status: 'Ended',
    gone: true,
  },
  { name: 'Ember Protocol', year: 2025, art: ['cogs', 'narrow', 'brick'], last: 38, runs: 124 },
  {
    name: 'The Long Meridian',
    year: 2025,
    art: ['doors', 'carved', 'night'],
    last: 44,
    seasons: [8, 8],
    seen: 12,
    pace: 8,
    runs: 61,
    status: 'Returning Series',
  },
  { name: 'A Map of Quiet', year: 2021, art: ['hills', 'typed', 'paper'], last: 51, runs: 109 },
  {
    name: 'Velvet Static',
    year: 2021,
    art: ['waves', 'plain', 'violet'],
    last: 58,
    seasons: [10, 10, 10, 10, 10],
    pace: 4,
    runs: 33,
    status: 'Ended',
  },
  {
    name: 'Glass Orchard',
    year: 2026,
    art: ['orchard', 'book', 'rose'],
    last: 66,
    seasons: [6],
    pace: 5,
    runs: 54,
    status: 'Returning Series',
  },
  {
    name: 'Second Moon Rising',
    year: 2020,
    art: ['orbits', 'narrow', 'amber'],
    last: 73,
    runs: 142,
    gone: true,
  },
  {
    name: 'Patient Machines',
    year: 2025,
    art: ['cogs', 'typed', 'moss'],
    last: 82,
    seasons: [8],
    pace: 6,
    runs: 46,
    status: 'Returning Series',
  },
  {
    name: 'Cassette Kingdom',
    year: 2021,
    art: ['doors', 'round', 'rose'],
    last: 95,
    seasons: [12, 12, 12, 12],
    pace: 5,
    runs: 26,
    status: 'Ended',
  },
  {
    name: 'North of Nowhere Bay',
    year: 2019,
    art: ['lighthouse', 'typed', 'coal'],
    last: 108,
    runs: 113,
  },
  {
    name: 'Orchid Street 9',
    year: 2023,
    art: ['city', 'book', 'violet'],
    last: 124,
    seasons: [8, 8, 8],
    pace: 6,
    runs: 43,
    status: 'Ended',
    gone: true,
  },
  {
    name: 'Good Evening, Gravity',
    year: 2022,
    art: ['comets', 'plain', 'ice'],
    last: 139,
    runs: 101,
  },
  {
    name: 'Hollow Parade',
    year: 2022,
    art: ['lanterns', 'narrow', 'moss'],
    last: 158,
    seasons: [10, 10, 10, 10],
    pace: 5,
    runs: 48,
    status: 'Ended',
  },
  {
    name: 'The Borrowed Tide',
    year: 2019,
    art: ['sunset', 'carved', 'wine'],
    last: 176,
    runs: 126,
  },
  {
    name: 'Copper & Ash',
    year: 2023,
    art: ['road', 'book', 'brick'],
    last: 214,
    seasons: [8, 8, 8],
    seen: 11,
    pace: 7,
    runs: 57,
    status: 'Returning Series',
  },
  {
    name: 'The Understudy Hour',
    year: 2020,
    art: ['umbrellas', 'round', 'wine'],
    last: 241,
    seasons: [6, 6, 6, 6, 6],
    pace: 5,
    runs: 39,
    status: 'Ended',
  },
  { name: 'Ten Past Never', year: 2024, art: ['rain', 'carved', 'coal'], last: 268, runs: 95 },
  {
    name: 'Winterproof',
    year: 2020,
    art: ['hills', 'plain', 'ice'],
    last: 296,
    seasons: [10, 10, 10, 10, 10],
    pace: 5,
    runs: 51,
    status: 'Ended',
  },
  {
    name: 'Seven Slow Rivers',
    year: 2017,
    art: ['sunset', 'round', 'mint'],
    last: 331,
    runs: 119,
    gone: true,
  },
  {
    name: 'The Salt Archive',
    year: 2024,
    art: ['doors', 'typed', 'sea'],
    last: null,
    seasons: [8],
    runs: 53,
    status: 'Returning Series',
    want: true,
  },
  {
    name: 'Field Notes for Ghosts',
    year: 2026,
    art: ['moth', 'typed', 'night'],
    last: null,
    runs: 107,
    want: true,
  },
  {
    name: 'The Paper Astronaut',
    year: 2025,
    art: ['kites', 'plain', 'night'],
    last: null,
    runs: 98,
  },
  {
    name: "The Cartographer's Son",
    year: 2022,
    art: ['road', 'carved', 'sea'],
    last: null,
    runs: 136,
    want: true,
  },
];

const EPISODES = [
  'A Quiet Forecast',
  'The Second Umbrella',
  'Salt on the Window',
  'What the Barometer Said',
  'Low Pressure',
  'Everyone but Ingrid',
  'The Roof, Again',
  'Eleven Buckets',
  'A Letter to the Wind',
  'Half a Rainbow',
  'The Man from Upstairs',
  'Dry Season',
  'Two Kinds of Thunder',
  'The Borrowed Coat',
  'Nobody Asked the Gulls',
  'A Door in the Fog',
  'Static',
  'The Longest Puddle',
  'Sunday, Mostly',
  'Copper Pipes',
  'The Weather Upstairs',
  'Forty Clouds',
  'A Very Small Flood',
  'What Stays Dry',
  'The Last Forecast',
  'After the Rain',
];

type Play = { season: number; number: number; at: number };
type Episode = { season: number; number: number; name: string };
type Title = MadeUp & { id: string; look: Art; episodes: Episode[]; plays: Play[] };

const ALL: Title[] = LIBRARY.map((title, index) => {
  const [scene, letters, palette] = title.art;
  const episodes = (title.seasons ?? []).flatMap((count, season) =>
    Array.from({ length: count }, (_, at) => ({ season: season + 1, number: at + 1 })),
  );
  return {
    ...title,
    id: title.name
      .toLowerCase()
      .replaceAll(/[^a-z0-9]+/g, '-')
      .replace(/-$/, ''),
    look: { scene, letters, palette: PALETTES[palette] },
    episodes: episodes.map((episode, at) => ({
      ...episode,
      // The first title is the one with a page of its own, and begins with the first name.
      name: EPISODES[(at + index * 7) % EPISODES.length] ?? '',
    })),
    plays: playsOf(title, episodes, index),
  };
});

/** Evenings with one to three episodes, counted back from the last one. */
function playsOf(title: MadeUp, episodes: Omit<Episode, 'name'>[], index: number): Play[] {
  if (title.last === null) return [];
  // The evening of `NOW` minus some days, at half past seven.
  const evening = (daysAgo: number) => now - daysAgo * DAY - 120 * MINUTE;
  if (!title.seasons) return [{ season: 0, number: 0, at: evening(title.last) + 35 * MINUTE }];
  const left = episodes.slice(0, title.seen ?? episodes.length);
  // One that was passed over, with seen ones on both sides.
  if (title.gap) left.splice(12, 1);
  const plays: Play[] = [];
  for (let daysAgo = title.last, turn = 0; left.length > 0; turn += 1) {
    const season = left.at(-1)?.season;
    const most = 1 + Math.floor(chance(index * 40 + turn) * 3);
    const some = left.splice(-Math.min(most, left.filter((one) => one.season === season).length));
    const start = evening(daysAgo) + Math.floor(chance(index + turn * 9) * 50) * MINUTE;
    plays.push(...some.map((one, at) => ({ ...one, at: start + at * (title.runs + 4) * MINUTE })));
    daysAgo += 1 + Math.floor(chance(index * 17 + turn) * (title.pace ?? 4) * 1.6);
    // The season before it was watched in the year before.
    if (left.length > 0 && left.at(-1)?.season !== season) daysAgo += 290;
  }
  return plays.sort((a, b) => a.at - b.at);
}

const iso = (ms: number) => new Date(ms).toISOString();
const isShow = (title: Title) => title.seasons !== undefined;
const picture = (title: Title) => `/${title.id}.jpg`;

function summary(title: Title): TitleSummary {
  const last = title.plays.at(-1);
  const total = title.episodes.length;
  const seen = isShow(title) ? title.plays.length : 0;
  const all = !isShow(title) || seen === total;
  return {
    id: title.id,
    key: title.id,
    kind: isShow(title) ? 'show' : 'movie',
    name: title.name,
    year: title.year,
    posterPath: picture(title),
    status: title.status ?? 'Released',
    nextAirDate: title.next ?? null,
    state: !last ? 'unwatched' : all ? 'seen' : 'in_progress',
    episodes: { total, seen },
    onDisk: !title.gone,
    lastWatchedAt: last ? iso(last.at) : null,
    lastWatchedPrecision: last ? 'exact' : null,
    hasGap: title.gap ?? false,
    want: title.want ?? false,
    dropped: false,
    excluded: false,
  };
}

const titles = ALL.map(summary);

const history: History = {
  titles: titles.map(({ id, kind, name, posterPath, state }) => ({
    id,
    kind,
    name,
    posterPath,
    state,
  })),
  plays: ALL.flatMap((title) =>
    title.plays.map(({ season, number, at }): HistoryPlay => {
      const episode = title.episodes.find((one) => one.season === season && one.number === number);
      return {
        id: `${title.id}-${season}-${number}`,
        titleId: title.id,
        season: episode ? season : null,
        number: episode ? number : null,
        name: episode?.name ?? null,
        runtimeMin: title.runs,
        watchedAt: iso(at),
        precision: 'exact',
        source: 'plex-history',
      };
    }),
  ),
};

/** What to go on with: the shows where an episode waits. */
const nextUp = ALL.flatMap((title): NextUp[] => {
  const last = title.plays.at(-1);
  // Nothing waits when the next episode is still to come, or when it was too long ago.
  if (!last || title.next || (title.last ?? 0) > 60) return [];
  const at = title.episodes.findIndex(
    (one) => one.season === last.season && one.number === last.number,
  );
  const stopped = title.episodes[at];
  const next = title.episodes[at + 1];
  if (!stopped || !next) return [];
  return [
    {
      titleId: title.id,
      name: title.name,
      posterPath: picture(title),
      backdropPath: picture(title),
      stoppedAfter: { ...stopped, watchedAt: iso(last.at), watchedPrecision: 'exact' },
      next,
      continues: true,
    },
  ];
});

/** The page of one show: two seasons behind it, a third that still comes out every week. */
function detail(title: Title): TitleDetail {
  const plays = new Map(title.plays.map((play) => [`${play.season}x${play.number}`, play]));
  const seasons = (title.seasons ?? []).map((count, index) => {
    const season = index + 1;
    const latest = season === title.seasons?.length;
    // The last season began four weeks before its newest episode, and the ones before it in September.
    const first = latest ? Date.parse('2026-11-29') : Date.parse(`${title.year + index}-09-08`);
    const episodes = title.episodes
      .filter((one) => one.season === season)
      .map(({ number, name }): EpisodeCell => {
        const play = plays.get(`${season}x${number}`);
        const at = play ? iso(play.at) : null;
        return {
          id: `${season}x${number}`,
          number,
          name,
          airDate: iso(first + (number - 1) * 7 * DAY).slice(0, 10),
          runtimeMin: title.runs,
          overview:
            'The radio promises sun. Ingrid takes her coat, two buckets and the key of the roof.',
          stillPath: null,
          seen: play !== undefined,
          playCount: play ? 1 : 0,
          manualPlays: 0,
          firstWatchedAt: at,
          firstWatchedPrecision: play ? 'exact' : null,
          lastWatchedAt: at,
          lastWatchedPrecision: play ? 'exact' : null,
          unmatched: false,
          gap: null,
        };
      });
    if (episodes.length !== count) throw new Error(`${title.name} lost an episode.`);
    return { season, episodes };
  });
  const at = (play: Play | undefined) => (play ? iso(play.at) : null);
  return {
    title: summary(title),
    ids: { tmdb: '000000', tvdb: '000000', imdb: 'tt0000000' },
    backdropPath: picture(title),
    overview:
      'In a town where it never stops raining, Ingrid mends the roofs of people who do not talk to each other. Then one morning it is dry.',
    runtimeMin: null,
    director: null,
    cast: [],
    collection: null,
    airing: {
      lastAirDate: '2026-12-27',
      next: { season: 3, number: 6, airDate: title.next ?? null },
      fetchedAt: iso(now - 17 * 60 * MINUTE),
    },
    figures: {
      plays: title.plays.length,
      rewatched: 0,
      manualPlays: 0,
      watchedMin: title.plays.length * title.runs,
      untimed: 0,
      firstWatchedAt: at(title.plays[0]),
      firstWatchedPrecision: 'exact',
      lastWatchedAt: at(title.plays.at(-1)),
      lastWatchedPrecision: 'exact',
    },
    recentActivity: title.plays.toReversed().map(
      (play): WatchMoment => ({
        id: `${play.season}x${play.number}`,
        season: play.season,
        number: play.number,
        name:
          title.episodes.find((one) => one.season === play.season && one.number === play.number)
            ?.name ?? null,
        watchedAt: iso(play.at),
        precision: 'exact',
        source: 'plex-history',
        rewatch: false,
      }),
    ),
    seasons,
  };
}

const [shown] = ALL;
if (shown?.name !== 'Tin Weather') throw new Error('The first title has the page that is shown.');

const svg = (body: string) => ({ type: 'image/svg+xml', body });
const TMDB = 'https://image.tmdb.org/t/p';
export const answers: Answers = {
  '/api/auth/me': { json: { isOwner: true } },
  '/api/titles': { json: { titles } },
  '/api/next-up': { json: { nextUp } },
  '/api/now-watching': { json: { nowWatching: [] } },
  '/api/history': { json: history },
  [`/api/titles/${shown.id}`]: { json: detail(shown) },
  // The page reads the colour of the poster from the smallest one.
  [`${TMDB}/w92${picture(shown)}`]: svg(poster(shown.name, shown.look)),
  [`${TMDB}/w1280${picture(shown)}`]: svg(wide(shown.look)),
  ...Object.fromEntries(
    ALL.map((title) => [`${TMDB}/w342${picture(title)}`, svg(poster(title.name, title.look))]),
  ),
  ...Object.fromEntries(
    ALL.filter((title) => nextUp.some((one) => one.titleId === title.id)).map((title) => [
      `${TMDB}/w780${picture(title)}`,
      svg(wide(title.look)),
    ]),
  ),
};

/** The posters load when they come into the window, so this waits for those that are in it. */
const posters = (page: Page) =>
  page.waitForFunction(() =>
    [...document.images].every(
      (image) =>
        image.getBoundingClientRect().top > innerHeight ||
        (image.complete && image.naturalWidth > 0),
    ),
  );
const wall: Shot = {
  path: '/',
  ready: async (page) => {
    await page.getByRole('heading', { name: 'Paper Comets' }).waitFor();
    await page.getByText('You stopped after').first().waitFor();
    await posters(page);
  },
};
const title: Shot = {
  path: `/titles/${shown.id}`,
  ready: async (page) => {
    await page.getByRole('heading', { level: 1, name: shown.name }).waitFor();
    await page.locator('[data-tint]').waitFor();
    await posters(page);
  },
};
const year: Shot = {
  path: '/year',
  ready: async (page) => {
    await page.getByRole('heading', { name: '2026' }).first().waitFor();
    await posters(page);
  },
};

/** The same page on a phone, where this comes right under the bar at the top. */
const from = (shot: Shot, name: string): Shot => ({
  ...shot,
  ready: async (page) => {
    await shot.ready(page);
    await page
      .getByRole('heading', { name })
      .first()
      .evaluate((heading) => {
        const start = heading.closest('li, header')?.getBoundingClientRect().top ?? 0;
        const bar = document.querySelector('header')?.getBoundingClientRect().height ?? 0;
        scrollBy({ top: start - bar - 14, behavior: 'instant' });
      });
    await posters(page);
  },
});

export const room: { laptop: Shot; phone: Shot } = {
  laptop: wall,
  phone: from(wall, 'Tin Weather'),
};
export const share: Shot = { ...wall, scale: 1.25 };
export const story: Record<string, StoryShot> = {
  title,
  year: { ...year, height: 700 },
};
