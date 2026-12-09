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
  visit: string;
  last: number;
  earned: number;
  reported: number;
  credited: number;
  playMs: number;
  playingSince: number;
  beaconPoints: number;
  sendingPoints: number;
  inFlight: Promise<boolean> | null;
}

let session: Session | null = null;
const listeners = new Set<() => void>();

export function beginSession(slug: GameSlug) {
  const visit = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  session = { game: slug, visit, last: 0, earned: 0, reported: 0, credited: 0, playMs: 0, playingSince: 0, beaconPoints: 0, sendingPoints: 0, inFlight: null };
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
  const points = Math.round(s.earned);
  if (points <= Math.max(s.reported, s.beaconPoints, s.sendingPoints) || s.playMs <= 0) return;
  const body = JSON.stringify({ game: s.game, visit: s.visit, points, seconds: s.playMs / 1000, token });
  if (beacon && navigator.sendBeacon?.("/api/scores", new Blob([body], { type: "application/json" }))) {
    s.beaconPoints = points;
    return;
  }

  s.sendingPoints = points;
  const request = fetch("/api/scores", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true })
    .then(async (response) => {
      if (!response.ok) return false;
      const { added } = await response.json();
      if (!Number.isFinite(added)) return false;
      s.reported = Math.max(s.reported, points);
      s.credited += added;
      return true;
    })
    .catch(() => false)
    .finally(() => {
      if (s.sendingPoints === points) s.sendingPoints = 0;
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
