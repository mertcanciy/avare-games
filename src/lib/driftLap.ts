const BEST_LAP_KEY = "saygimdan-drift-best-lap";

export function readDriftBestLap(): number {
  try {
    const time = Number(localStorage.getItem(BEST_LAP_KEY));
    return Number.isFinite(time) && time > 0 ? time : 0;
  } catch {
    return 0;
  }
}

export function writeDriftBestLap(time: number) {
  try {
    localStorage.setItem(BEST_LAP_KEY, String(time));
  } catch {
    /* Keep the in-game record if storage is unavailable. */
  }
}

export function formatLapTime(time: number): string {
  const minutes = Math.floor(time / 60);
  const seconds = time - minutes * 60;
  return `${minutes}:${seconds < 10 ? "0" : ""}${seconds.toFixed(1)}`;
}
