"use client";

import { devLeaderboardTime, leaderboardWeek } from "./leaderboardWeek";

let offset: number | undefined;
let period: ReturnType<typeof leaderboardWeek> | undefined;

function clockOffset() {
  if (typeof window === "undefined") return 0;
  if (offset === undefined) {
    const real = Date.now();
    offset = (devLeaderboardTime(new URLSearchParams(window.location.search)) ?? real) - real;
  }
  return offset;
}

export function leaderboardNow() {
  return Date.now() + clockOffset();
}

export function currentLeaderboardWeek(at = leaderboardNow()) {
  if (!period || at < period.startAt || at >= period.endAt) period = leaderboardWeek(at);
  return period;
}

export function withLeaderboardTime(path: string) {
  if (!clockOffset()) return path;
  return `${path}${path.includes("?") ? "&" : "?"}now=${encodeURIComponent(new Date(leaderboardNow()).toISOString())}`;
}
