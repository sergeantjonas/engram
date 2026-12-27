import { describe, expect, it } from 'vitest';
import {
  AWAY_MS,
  composeOutage,
  composeTokenRefused,
  type Failures,
  type OutageInput,
  planOutage,
} from './outage.js';

const MINUTE = 60_000;
const NOW = new Date('2026-12-28T12:00:00Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE);

const plan = (over: Partial<OutageInput> = {}) =>
  planOutage({
    now: NOW,
    status: 'connected',
    failures: null,
    checkedAt: ago(5),
    ongoing: false,
    lostStopAt: null,
    ...over,
  });

const failed = (count: number): Failures => ({ count, since: ago(count * 5) });

describe('planOutage', () => {
  it('opens nothing while Tautulli has Plex', () => {
    expect(plan()).toEqual({ failures: null, open: [], ends: false });
  });

  it('opens nothing on the first check there ever was', () => {
    expect(plan({ checkedAt: null }).open).toEqual([]);
  });

  it('counts failed checks, and forgets them on one that is not', () => {
    expect(plan({ status: 'plex-lost' }).failures).toEqual({ count: 1, since: NOW });
    const second = plan({ status: 'plex-lost', failures: failed(1) });
    expect(second.failures).toEqual({ count: 2, since: ago(5) });
    expect(second.open).toEqual([]);
    expect(plan({ failures: failed(2) }).failures).toBeNull();
  });

  it('opens an outage on the third in a row, dated from the first', () => {
    expect(plan({ status: 'plex-lost', failures: failed(2) }).open).toEqual([
      { reason: 'plex-lost', startedAt: ago(10), endedAt: null },
    ]);
  });

  it('ends the one on record once Tautulli has Plex again, and opens no other meanwhile', () => {
    expect(plan({ ongoing: true })).toEqual({ failures: null, open: [], ends: true });
    const still = plan({ ongoing: true, status: 'tautulli-down', failures: failed(9) });
    expect(still).toMatchObject({ open: [], ends: false });
  });

  // The night the box was off: nobody was there to hear what was stopped.
  it('records that Engram was away, for longer than a deploy takes', () => {
    expect(plan({ checkedAt: ago(16 * 60) }).open).toEqual([
      { reason: 'engram-away', startedAt: ago(16 * 60), endedAt: NOW },
    ]);
    expect(plan({ checkedAt: new Date(NOW.getTime() - AWAY_MS) }).open).toEqual([]);
  });

  it('records a stop that could not be stored', () => {
    expect(plan({ lostStopAt: ago(2) }).open).toEqual([
      { reason: 'stop-lost', startedAt: ago(2), endedAt: NOW },
    ]);
  });
});

describe('composeOutage', () => {
  const startedAt = new Date('2026-11-03T13:39:00Z');
  const endedAt = new Date('2026-12-24T12:40:00Z');
  const compose = (over: Partial<Parameters<typeof composeOutage>[0]>, now = NOW) =>
    composeOutage({ reason: 'plex-lost', startedAt, endedAt, ...over }, now, 'Europe/Brussels');

  it('says once that it is there, whenever it is asked', () => {
    const message = compose({ endedAt: null });
    expect(message).toEqual({
      key: 'plays-lost@2026-11-03T13:39:00.000Z',
      title: 'Tautulli has lost Plex',
      body: 'Since 3 Nov, 14:39. What you watch does not reach Engram until it is back.',
    });
    expect(compose({ endedAt: null }, ago(-9999)).key).toBe(message.key);
    expect(compose({ endedAt: null, reason: 'tautulli-down' }).title).toBe(
      'Tautulli does not answer',
    );
  });

  it('asks for a walk once it is over, under a new key every day', () => {
    const first = compose({}, endedAt);
    expect(first).toEqual({
      key: 'walk-due@2026-12-24T12:40:00.000Z@0',
      title: 'Run a walk: plays may be missing',
      body: 'Tautulli had lost Plex from 3 Nov, 14:39 to 24 Dec, 13:40.\nRun pnpm walk in the Engram folder on the laptop.',
    });
    expect(compose({}, new Date(endedAt.getTime() + 23 * 60 * MINUTE)).key).toBe(first.key);
    expect(compose({}, new Date(endedAt.getTime() + 24 * 60 * MINUTE)).key).toMatch(/@1$/);
  });

  it('names what happened', () => {
    expect(compose({ reason: 'tautulli-down' }).body).toMatch(/^Tautulli did not answer from/);
    expect(compose({ reason: 'engram-away' }).body).toMatch(/^Engram was down from/);
    expect(compose({ reason: 'stop-lost' }).body).toMatch(
      /^Engram could not store what you stopped watching on 3 Nov, 14:39\./,
    );
  });
});

it('says once a day that the token is refused', () => {
  expect(composeTokenRefused(NOW).key).toBe('tautulli-token@2026-12-28');
});
