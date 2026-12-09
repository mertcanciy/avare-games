"use client";

/*
 * Points earned in one visit to a game, added to the leaderboard when the
 * player leaves (and on pause / app to background, so a killed tab doesn't
 * lose them). The games only report their HUD score: a drop (F-16 crash, R)
 * starts a new run, so earned = the sum of the score's increases.
 */
import { GameSlug } from "./games";
import { useUserStore } from "./store";

interface Session {
  game: GameSlug;
  last: number;
  earned: number;
  reported: number;
  credited: number;
  playMs: number;
  reportedMs: number;
  playingSince: number;
  beaconPoints: number;
  beaconMs: number;
  sendingPoints: number;
  sendingMs: number;
  inFlight: Promise<boolean> | null;
}

let session: Session | null = null;
const listeners = new Set<() => void>();

export function beginSession(slug: GameSlug) {
  session = { game: slug, last: 0, earned: 0, reported: 0, credited: 0, playMs: 0, reportedMs: 0, playingSince: 0, beaconPoints: 0, beaconMs: 0, sendingPoints: 0, sendingMs: 0, inFlight: null };
  emit();
}

/** The game's current score (called when its HUD changes). */
export function trackScore(score: number) {
  if (!session || !Number.isFinite(score)) return;
  session.earned += score >= session.last ? score - session.last : score;
  session.last = score;
  emit();
}

/** Only time actually playing counts toward what the server accepts. */
export function setPlaying(on: boolean) {
  if (!session) return;
  const now = performance.now();
  if (on && !session.playingSince) session.playingSince = now;
  if (!on && session.playingSince) {
    session.playMs += now - session.playingSince;
    session.playingSince = 0;
  }
}

export function sessionPendingPoints() {
  return session ? Math.round(session.earned - session.reported) : 0;
}

export function sessionCreditedPoints() {
  return session?.credited ?? 0;
}

/** Sends the points not reported yet. `beacon`: the page is going away. */
export function flushScore(beacon = false): Promise<void> {
  const token = useUserStore.getState().user?.token;
  return session && token ? send(session, token, beacon) : Promise.resolve();
}

async function send(s: Session, token: string, beacon: boolean): Promise<void> {
  if (!beacon && s.inFlight) {
    if (await s.inFlight) await send(s, token, beacon);
    return;
  }
  if (s.playingSince) {
    const now = performance.now();
    s.playMs += now - s.playingSince;
    s.playingSince = now;
  }
  const played = s.playMs;
  const points = Math.round(s.earned - s.reported - s.beaconPoints - s.sendingPoints);
  const ms = played - s.reportedMs - s.beaconMs - s.sendingMs;
  if (points <= 0 || ms <= 0) return;
  const body = JSON.stringify({ game: s.game, points, seconds: ms / 1000, token });
  if (beacon && navigator.sendBeacon?.("/api/scores", new Blob([body], { type: "application/json" }))) {
    s.beaconPoints += points;
    s.beaconMs += ms;
    return;
  }

  s.sendingPoints += points;
  s.sendingMs += ms;
  const request = fetch("/api/scores", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true })
    .then(async (response) => {
      if (!response.ok) return false;
      const { added } = await response.json();
      if (!Number.isFinite(added)) return false;
      s.reported += points;
      s.reportedMs += ms;
      s.credited += added;
      return true;
    })
    .catch(() => false)
    .finally(() => {
      s.sendingPoints -= points;
      s.sendingMs -= ms;
      if (s === session) emit();
    });
  const previous = s.inFlight;
  const pending = previous ? Promise.all([previous, request]).then(([a, b]) => a || b) : request;
  s.inFlight = pending;
  await pending;
  if (s.inFlight === pending) s.inFlight = null;
}

export function subscribeSession(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emit() {
  for (const cb of listeners) cb();
}
