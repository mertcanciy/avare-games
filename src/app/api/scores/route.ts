import { db, k } from "@/lib/server/db";
import { MAX_POINTS_PER_SEC, POINTS_BURST, SCORE_VISIT_MS, isGameSlug } from "@/lib/scores";
import { bearer, playerIdFromToken } from "@/lib/server/players";

const MAX_CHUNK_SEC = 60 * 60;
const SCORE_TTL = 60 * 60 * 24;
const VISIT_CLOCK_GRACE_MS = 5 * 60 * 1000;

const REPORT_VISIT = `
local points, seconds, now = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
local visit = redis.call("HMGET", KEYS[1], "points", "seconds", "added")
local previous = tonumber(visit[1]) or 0
if points == previous then return {tonumber(visit[3]) or 0, redis.call("ZSCORE", KEYS[3], ARGV[8]) or "0"} end
if points < previous then return {0, "0"} end

local elapsed = seconds - (tonumber(visit[2]) or 0)
if elapsed <= 0 then return {0, "0"} end
local last = tonumber(redis.call("GET", KEYS[2]))
if last then elapsed = math.min(elapsed, (now - last) / 1000 + 5) end
elapsed = math.min(elapsed, tonumber(ARGV[4]))
local added = math.max(0, math.min(points - previous, math.floor(tonumber(ARGV[5]) * elapsed + tonumber(ARGV[6]) + 0.5)))
redis.call("HSET", KEYS[1], "points", ARGV[1], "seconds", ARGV[2], "added", added)
redis.call("EXPIRE", KEYS[1], ARGV[7])
redis.call("SET", KEYS[2], math.max(last or 0, now), "EX", ARGV[9])
local total = "0"
if added > 0 then
  total = redis.call("ZINCRBY", KEYS[3], added, ARGV[8])
  redis.call("ZINCRBY", KEYS[4], added, ARGV[8])
end
return {added, total}
`;

/**
 * Reports a cumulative visit snapshot (or a delta from older clients).
 * Sent on pause / leaving the game (sendBeacon may send the token in the body).
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as
    | { game?: unknown; visit?: unknown; points?: unknown; seconds?: unknown; token?: unknown }
    | null;
  const game = body?.game;
  if (!isGameSlug(game)) return Response.json({ error: "bad game" }, { status: 400 });
  const token = bearer(req) ?? (typeof body?.token === "string" ? body.token : null);
  const id = await playerIdFromToken(token);
  if (!id) return Response.json({ error: "signed out" }, { status: 401 });

  const points = Math.floor(Number(body?.points));
  let seconds = Number(body?.seconds);
  if (!Number.isSafeInteger(points) || points <= 0 || !Number.isFinite(seconds) || seconds <= 0) {
    return Response.json({ added: 0 });
  }

  const r = db();
  const now = Date.now();
  if (body?.visit !== undefined) {
    const visit = typeof body.visit === "string" ? /^(\d{13}):[a-f0-9]{32}$/.exec(body.visit) : null;
    if (!visit) {
      return Response.json({ error: "bad visit" }, { status: 400 });
    }
    const started = Number(visit[1]);
    const expires = started + SCORE_VISIT_MS + VISIT_CLOCK_GRACE_MS;
    if (started > now + VISIT_CLOCK_GRACE_MS || expires <= now) {
      return Response.json({ error: "expired visit" }, { status: 400 });
    }
    const [added, total] = await r.eval<(string | number)[], [number | string, number | string]>(
      REPORT_VISIT,
      [`score-visit:${id}:${game}:${body.visit}`, k.last(id, game), k.lb(game), k.lb("all")],
      [points, seconds, now, MAX_CHUNK_SEC, MAX_POINTS_PER_SEC[game], POINTS_BURST, Math.ceil((expires - now) / 1000), id, SCORE_TTL],
    );
    return Response.json({ added: Number(added), total: Number(added) > 0 ? Number(total) : undefined });
  }

  // time played can't exceed the time since the last report
  const last = await r.get<number>(k.last(id, game));
  if (last) seconds = Math.min(seconds, (now - Number(last)) / 1000 + 5);
  seconds = Math.min(seconds, MAX_CHUNK_SEC);
  const added = Math.max(0, Math.min(points, Math.round(MAX_POINTS_PER_SEC[game] * seconds + POINTS_BURST)));

  const p = r.pipeline();
  p.set(k.last(id, game), now, { ex: SCORE_TTL });
  if (added > 0) {
    p.zincrby(k.lb(game), added, id);
    p.zincrby(k.lb("all"), added, id);
  }
  const res = await p.exec();
  return Response.json({ added, total: added > 0 ? Number(res[1]) : undefined });
}
