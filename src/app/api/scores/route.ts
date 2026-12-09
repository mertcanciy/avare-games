import { db, k } from "@/lib/server/db";
import { MAX_POINTS_PER_SEC, POINTS_BURST, isGameSlug } from "@/lib/scores";
import { bearer, playerIdFromToken } from "@/lib/server/players";

const MAX_CHUNK_SEC = 60 * 60;
const SCORE_TTL = 60 * 60 * 24;
const RECEIPT_TTL = 90 * SCORE_TTL;

const REPORT_BATCH = `
local id = ARGV[1]
local receipt = redis.call("GET", KEYS[1])
if receipt then return {tonumber(receipt), redis.call("ZSCORE", KEYS[3], id) or "0"} end

local points, seconds, now = tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4])
local window, rate, burst = tonumber(ARGV[5]), tonumber(ARGV[6]), tonumber(ARGV[7])
local budget = redis.call("HMGET", KEYS[2], "at", "points")
local at = tonumber(budget[1]) or now
local capacity = rate * window + burst
local available = math.min(capacity, (tonumber(budget[2]) or capacity) + rate * math.max(0, now - at) / 1000)
local added = math.min(points, math.floor(available), math.floor(rate * math.min(seconds, window) + burst + 0.5))
redis.call("SET", KEYS[1], added, "EX", ARGV[8])
redis.call("HSET", KEYS[2], "at", math.max(at, now), "points", available - added)
redis.call("EXPIRE", KEYS[2], ARGV[9])
local total = "0"
if added > 0 then
  total = redis.call("ZINCRBY", KEYS[3], added, id)
  redis.call("ZINCRBY", KEYS[4], added, id)
end
return {added, total}
`;

/**
 * Reports a score increment with a durable receipt (or a delta from older clients).
 * Sent on pause / leaving the game (sendBeacon may send the token in the body).
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as
    | { game?: unknown; batch?: unknown; points?: unknown; seconds?: unknown; token?: unknown }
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
  if (body?.batch !== undefined) {
    if (typeof body.batch !== "string" || !/^[a-f0-9]{32}$/.test(body.batch)) {
      return Response.json({ error: "bad batch" }, { status: 400 });
    }
    const [added, total] = await r.eval<(string | number)[], [number | string, number | string]>(
      REPORT_BATCH,
      [`score-batch:${id}:${game}:${body.batch}`, `score-budget:${id}:${game}`, k.lb(game), k.lb("all")],
      [id, points, seconds, now, MAX_CHUNK_SEC, MAX_POINTS_PER_SEC[game], POINTS_BURST, RECEIPT_TTL, SCORE_TTL],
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
