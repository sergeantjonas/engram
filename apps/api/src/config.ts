import { z } from 'zod';
import {
  LIVE,
  LOCAL,
  OWNER_GITHUB_USER_ID,
  PLEX_ACCOUNT_IDS,
  type Settings,
  TAUTULLI_USER_IDS,
} from './settings.ts';

/** Unset as well when it is empty, which is what Compose passes for a variable that it has not. */
const optional = <T extends z.ZodType>(type: T) =>
  z.preprocess((raw) => (raw === '' ? undefined : raw), type.optional());

/**
 * Engram runs on a different host from the media stack, so every inbound
 * webhook crosses the public internet. `WEBHOOK_SECRET` is what stops an
 * unauthenticated stranger writing into the watch history, and there is no
 * sensible default for it.
 */
const schema = z.object({
  WEBHOOK_SECRET: z.string().min(16, 'WEBHOOK_SECRET must be at least 16 characters'),
  TMDB_API_KEY: z.string().optional(),
  GITHUB_OAUTH_CLIENT_SECRET: z.string().min(1),

  /**
   * What the nightly library walk presents to `POST /ingest/plex-library`.
   *
   * Its own secret rather than `WEBHOOK_SECRET`, though both live on the
   * Bytesized slot, so that either can be rotated without the other. Optional
   * the way the TMDB key is: unset, the API boots and that one route answers
   * 503.
   */
  INGEST_SECRET: optional(z.string().min(16, 'INGEST_SECRET must be at least 16 characters')),

  /**
   * The one Plex server whose walk may be written, by its `machineIdentifier`.
   *
   * A walk marks whatever it did not see as gone, and a token reaches every
   * server shared with its account, so a walk of somebody else's server would
   * fill the wall with their library and sweep this one away. Optional like the
   * secret above, and the route needs both. No secret, but this repo is public
   * and the id is nowhere in it.
   */
  PLEX_SERVER_ID: optional(
    z
      .string()
      .regex(
        /^[0-9a-f]{40}$/,
        "PLEX_SERVER_ID must be the server's 40-character machineIdentifier",
      ),
  ),

  /**
   * The bearer token that names Engram to the hub — its
   * `SOURCE_ENGRAM_SECRET`, which refuses anything shorter or with spaces.
   * Unset, alerts are still decided and wait in the `alert` table.
   */
  NOTIFY_SECRET: optional(
    z
      .string()
      .regex(/^[\x21-\x7e]+$/, 'NOTIFY_SECRET must be printable ASCII without spaces')
      .min(32, 'NOTIFY_SECRET must be at least 32 characters'),
  ),

  /**
   * The ping key of Engram's project at healthchecks.io. Unset, the backfill
   * runs and nobody hears of it, so its check goes quiet and alerts.
   */
  HC_PING_KEY: optional(z.string().regex(/^[\w-]+$/, 'HC_PING_KEY must be a ping key')),

  /**
   * Signs the OAuth `state` and nothing else. The floor is what
   * `openssl rand -hex 32` produces, so a passphrase short enough to guess
   * cannot be substituted for it.
   */
  OAUTH_STATE_SECRET: z.string().min(64, 'OAUTH_STATE_SECRET must be at least 64 characters'),
});

/** The id of the OAuth app on a laptop, which has one of its own. */
const localApp = z.object({ GITHUB_OAUTH_CLIENT_ID: z.string().min(1) });
const database = z.object({ DATABASE_URL: z.string().min(1) });

export type Config = z.infer<typeof schema> &
  Settings & {
    OWNER_GITHUB_USER_ID: string;
    PLEX_ACCOUNT_IDS: string[];
    TAUTULLI_USER_IDS: string[];
  };

function orThrow<T>(result: z.ZodSafeParseResult<T>): T {
  if (result.success) return result.data;
  // The issues only, never the values: nearly all of these are secrets.
  const issues = result.error.issues
    .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  throw new Error(`Invalid configuration:\n${issues}`);
}

/**
 * `pnpm dev` and `platform contract` set `EXAMPLE_SECRETS`, and have to start
 * without an OAuth app. Signing in then fails at GitHub until `.env` has an id.
 */
function readLocalApp(env: NodeJS.ProcessEnv): z.infer<typeof localApp> {
  if (env.EXAMPLE_SECRETS === 'true' && !env.GITHUB_OAUTH_CLIENT_ID) {
    return { GITHUB_OAUTH_CLIENT_ID: 'example' };
  }
  return orThrow(localApp.safeParse(env));
}

/** The secrets of the environment, with the settings of the site it runs as. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const secrets = orThrow(schema.safeParse(env));
  // The image sets it, and nothing on a laptop does.
  const site = env.NODE_ENV === 'production' ? LIVE : { ...LOCAL, ...readLocalApp(env) };
  return { ...secrets, ...site, OWNER_GITHUB_USER_ID, PLEX_ACCOUNT_IDS, TAUTULLI_USER_IDS };
}

/**
 * The database, for the scripts that run once and exit. Those that read nothing
 * else should not need an OAuth app before they can start. The server does not
 * ask for it here: `openDatabase` reads it, and refuses to start the image without.
 */
export function loadDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return orThrow(database.safeParse(env)).DATABASE_URL;
}
