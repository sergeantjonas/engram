import type { NotifyMessage } from '../notify/client.js';

/**
 * When the owner's plays may be missing from the record.
 *
 * Tautulli reports a stop once and never again, so what it could not say, or
 * what nobody was there to hear, is lost to it. Plex still knows, and a walk by
 * hand brings it back: the only thing needed is to notice.
 */
export type OutageReason = 'tautulli-down' | 'plex-lost' | 'engram-away' | 'stop-lost';

/** What Tautulli's status address said: that it has Plex, that it has not, or nothing. */
export type TautulliStatus = 'connected' | 'plex-lost' | 'tautulli-down';

/** Checks in a row that did not say `connected`, and when the first was. */
export interface Failures {
  count: number;
  since: Date;
}

/** One failed check is a restart or a slow answer; the third comes ten minutes later. */
export const FAILED_CHECKS = 3;

/** Longer than any deploy, and three checks missed. */
export const AWAY_MS = 15 * 60_000;

export interface OutageInput {
  now: Date;
  status: TautulliStatus;
  failures: Failures | null;
  /** The last check of this process or the one before it; null on the first ever. */
  checkedAt: Date | null;
  /** Whether an outage of Tautulli is on record that has not ended. */
  ongoing: boolean;
  /** When a stop arrived that could not be stored, since the last check. */
  lostStopAt: Date | null;
}

export interface NewOutage {
  reason: OutageReason;
  startedAt: Date;
  /** Null while it lasts, which only one of Tautulli can. */
  endedAt: Date | null;
}

export interface OutagePlan {
  failures: Failures | null;
  open: NewOutage[];
  /** Whether the outage on record is over. */
  ends: boolean;
}

/**
 * What one check adds to the record of outages.
 *
 * Pure. While one lasts nothing else is opened: the walk that has to follow it
 * covers whatever else went missing in the meantime.
 */
export function planOutage(input: OutageInput): OutagePlan {
  const { now, status, checkedAt, ongoing, lostStopAt } = input;
  const failures =
    status === 'connected'
      ? null
      : { count: (input.failures?.count ?? 0) + 1, since: input.failures?.since ?? now };
  if (ongoing) return { failures, open: [], ends: status === 'connected' };

  const open: NewOutage[] = [];
  if (checkedAt !== null && now.getTime() - checkedAt.getTime() > AWAY_MS) {
    open.push({ reason: 'engram-away', startedAt: checkedAt, endedAt: now });
  }
  if (lostStopAt !== null) {
    open.push({ reason: 'stop-lost', startedAt: lostStopAt, endedAt: now });
  }
  if (status !== 'connected' && failures !== null && failures.count >= FAILED_CHECKS) {
    open.push({ reason: status, startedAt: failures.since, endedAt: null });
  }
  return { failures, open, ends: false };
}

const DAY = 24 * 60 * 60_000;

/** In the process's own timezone, which production sets to the owner's. */
function when(at: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone === undefined ? {} : { timeZone }),
  }).format(at);
}

function whatHappened(outage: NewOutage & { endedAt: Date }, timeZone?: string): string {
  const from = when(outage.startedAt, timeZone);
  const span = `from ${from} to ${when(outage.endedAt, timeZone)}`;
  switch (outage.reason) {
    case 'plex-lost':
      return `Tautulli had lost Plex ${span}.`;
    case 'tautulli-down':
      return `Tautulli did not answer ${span}.`;
    case 'engram-away':
      return `Engram was down ${span}.`;
    case 'stop-lost':
      return `Engram could not store what you stopped watching on ${from}.`;
  }
}

/**
 * What to tell the owner about one outage: that it is there, once, and when it
 * is over that a walk is due, again every day until one arrives. The key names
 * the message, so the hub delivers each once however often it is posted.
 */
export function composeOutage(outage: NewOutage, now: Date, timeZone?: string): NotifyMessage {
  const { startedAt, endedAt, reason } = outage;
  if (endedAt === null) {
    return {
      key: `plays-lost@${startedAt.toISOString()}`,
      title: reason === 'plex-lost' ? 'Tautulli has lost Plex' : 'Tautulli does not answer',
      body: `Since ${when(startedAt, timeZone)}. What you watch does not reach Engram until it is back.`,
    };
  }
  const day = Math.max(0, Math.floor((now.getTime() - endedAt.getTime()) / DAY));
  return {
    key: `walk-due@${endedAt.toISOString()}@${day}`,
    title: 'Run a walk: plays may be missing',
    body: `${whatHappened({ ...outage, endedAt }, timeZone)}\nRun pnpm walk in the Engram folder on the laptop.`,
  };
}

/** plex.tv refuses Tautulli's token. It can still have the server, so no outage by itself. */
export function composeTokenRefused(at: Date): NotifyMessage {
  return {
    key: `tautulli-token@${at.toISOString().slice(0, 10)}`,
    title: "Plex refuses Tautulli's token",
    body: 'Plays stop arriving once it loses the server. Sign in to Plex again in Tautulli.',
  };
}
