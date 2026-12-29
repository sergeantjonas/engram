/**
 * What is not secret and belongs to this one site, so that a change to it is a
 * merge like any other. The secrets come from the environment (`config.ts`).
 */
export interface Settings {
  /**
   * The SPA's origin: the CORS allowlist and the absolute target of the
   * post-login redirect. Exactly what a browser sends, without a slash at the
   * end: `next` is appended to it, and `//path` reads as a host.
   */
  WEB_ORIGIN: string;
  /**
   * The page and the API are on two names, and a cookie without a domain would
   * be dropped on every call of the page. Unset on localhost, where they share one.
   */
  SESSION_COOKIE_DOMAIN: string | undefined;
  /** The OAuth app at GitHub. Every sign-in shows it in the address. */
  GITHUB_OAUTH_CLIENT_ID: string;
}

export const LIVE: Settings = {
  WEB_ORIGIN: 'https://engram.vyoh.gg',
  SESSION_COOKIE_DOMAIN: '.engram.vyoh.gg',
  GITHUB_OAUTH_CLIENT_ID: 'Ov23li4Lcqv5XgUppIrS',
};

/** On a laptop, where the OAuth app is another one and its id is in `.env`. */
export const LOCAL: Omit<Settings, 'GITHUB_OAUTH_CLIENT_ID'> = {
  WEB_ORIGIN: 'http://localhost:2011',
  SESSION_COOKIE_DOMAIN: undefined,
};

/**
 * The owner's numeric GitHub id, never the login. A login can be renamed and
 * the freed name claimed by someone else, who would then inherit the watch
 * history; the id is permanent.
 */
export const OWNER_GITHUB_USER_ID = '10808486';

/**
 * Whose plays may be stored, as Plex account ids.
 *
 * The server is shared. A housemate's viewing landing in this record would
 * be wrong twice over: the figures stop describing anyone, and the app
 * starts keeping a log of what somebody else watched without being asked.
 * So the allowlist is enforced where events are planned and a play by
 * anyone else is dropped rather than written — filtering on read would
 * leave the row on disk, which is the part that needed consent.
 *
 * `1` is the server owner on every Plex install and was verified as this
 * owner's on 2026-09-17: all 86 history rows carry it, and every other account
 * id on the server returns nothing.
 */
export const PLEX_ACCOUNT_IDS: string[] = ['1'];

/**
 * Whose plays Tautulli may report, as Tautulli's own user ids.
 *
 * Separate from `PLEX_ACCOUNT_IDS` because the two are different
 * namespaces, which is a thing measured rather than assumed: for the same
 * owner, Plex's history endpoint says account `1` and Tautulli's
 * `{user_id}` says this. One list holding both would work and then fail
 * the first time somebody adds a Plex account id here to exclude a
 * housemate and nothing happens, because it is the wrong namespace for
 * this source.
 */
export const TAUTULLI_USER_IDS: string[] = ['7597797'];

/** Says without a key whether Tautulli has Plex. */
export const TAUTULLI_STATUS_URL = 'https://tautulli.vyoh.gg/tautulli/server_status';

/**
 * The notify hub, which owns the Discord webhook, so Engram never holds one.
 * Alerts go there once `NOTIFY_SECRET` is set, and wait in `alert` until then.
 */
export const NOTIFY_ORIGIN = 'https://notify.vyoh.gg';
