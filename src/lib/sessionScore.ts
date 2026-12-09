"use client";

import { GameSlug } from "./games";
import { isGameSlug } from "./scores";
import { useUserStore } from "./store";

interface Batch {
  game: GameSlug;
  batch: string;
  points: number;
  seconds: number;
}

interface Session {
  game: GameSlug;
  player: string | null;
  last: number;
  points: number;
  credited: number;
  playMs: number;
  playingSince: number | null;
  pending: Set<string>;
}

let session: Session | null = null;
const listeners = new Set<() => void>();
const pending = new Map<string, Batch>();
const inFlight = new Map<string, Promise<void>>();

export function beginSession(game: GameSlug) {
  session = { game, player: null, last: 0, points: 0, credited: 0, playMs: 0, playingSince: null, pending: new Set() };
  emit();
}

export function trackScore(score: number) {
  if (!session || !Number.isFinite(score)) return;
  session.points += score >= session.last ? score - session.last : score;
  session.last = score;
  emit();
}

export function setPlaying(on: boolean) {
  if (!session) return;
  if (on && !session.player) session.player = useUserStore.getState().user?.id ?? null;
  const now = performance.now();
  if (session.playingSince !== null) session.playMs += now - session.playingSince;
  session.playingSince = on ? now : null;
}

export function sessionPendingPoints() {
  if (!session) return 0;
  let points = session.points;
  for (const key of session.pending) points += pending.get(key)?.points ?? 0;
  return Math.round(points);
}

export function sessionCreditedPoints() {
  return session?.credited ?? 0;
}

function restore(prefix: string) {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix) || pending.has(key)) continue;
      const value = JSON.parse(localStorage.getItem(key) ?? "null") as Batch | null;
      if (value && key === prefix + value.batch && /^[a-f0-9]{32}$/.test(value.batch)
        && isGameSlug(value.game) && Number.isSafeInteger(value.points) && value.points > 0
        && Number.isFinite(value.seconds) && value.seconds > 0) pending.set(key, value);
    }
  } catch {
    // In-memory uploads still work when storage is unavailable.
  }
}

export async function flushScore(beacon = false) {
  const user = useUserStore.getState().user;
  if (!user) return;
  const prefix = `saygimdan-score:${user.id}:`;
  const current = session;
  if (current?.player === user.id) {
    setPlaying(current.playingSince !== null);
    const points = Math.round(current.points);
    if (points > 0 && current.playMs > 0) {
      const batch = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
      const value = { game: current.game, batch, points, seconds: current.playMs / 1000 };
      const key = prefix + batch;
      pending.set(key, value);
      current.pending.add(key);
      current.points -= points;
      current.playMs = 0;
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Fall back to the in-memory queue.
      }
    }
  }
  restore(prefix);
  const uploads: Promise<void>[] = [];
  for (const [key, batch] of pending) {
    if (!key.startsWith(prefix)) continue;
    const body = JSON.stringify({ ...batch, token: user.token });
    if (beacon && navigator.sendBeacon?.("/api/scores", new Blob([body], { type: "application/json" }))) continue;
    let upload = inFlight.get(key);
    if (!upload) {
      upload = fetch("/api/scores", { method: "POST", body, headers: { "Content-Type": "application/json" }, keepalive: true })
        .then(async (response) => {
          if (!response.ok) return;
          const { added } = await response.json();
          if (!Number.isFinite(added)) return;
          pending.delete(key);
          try {
            localStorage.removeItem(key);
          } catch {
            // A replay remains safe if removal fails.
          }
          if (session?.pending.delete(key)) {
            session.credited += added;
            emit();
          }
        })
        .catch(() => {})
        .finally(() => { inFlight.delete(key); });
      inFlight.set(key, upload);
    }
    uploads.push(upload);
  }
  await Promise.all(uploads);
}

export function subscribeSession(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emit() {
  for (const cb of listeners) cb();
}
