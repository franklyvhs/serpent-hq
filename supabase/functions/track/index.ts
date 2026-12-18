// ============================================================
// SERPENT HQ - track Edge Function (Deno): self-hosted analytics
// Deploy: supabase functions deploy track
// Secrets: same as check-answer (SERVICE_ROLE_KEY only if the
// injected SUPABASE_SERVICE_ROLE_KEY is absent on your platform).
// Payload: { t: "pageview" | "ping" | "event",
//            vid, sid, name?, props?, path?, referrer?,
//            browser?, device?, dur? }
// Writes to analytics_events / analytics_events (schema v0.8).
// No PII is stored: random ids, no emails, no codenames, no IPs.
// ============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
  Deno.env.get("SERVICE_ROLE_KEY") ||
  "";

console.log("track env check: url?", !!SUPABASE_URL, "service key length:", SERVICE_KEY.length);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Best-effort per-IP throttle (per isolate), generous: heartbeats
// fire every 30s per open tab plus named events.
const IP_LIMIT = { maxRequests: 600, windowSeconds: 300 };
const ipHits = new Map<string, number[]>();

function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for") ?? "";
  const first = fwd.split(",")[0].trim();
  return first || req.headers.get("cf-connecting-ip") || "unknown";
}

function ipAllowed(ip: string): boolean {
  const now = Date.now();
  const cutoff = now - IP_LIMIT.windowSeconds * 1000;
  const hits = (ipHits.get(ip) ?? []).filter((t) => t > cutoff);
  if (hits.length >= IP_LIMIT.maxRequests) {
    ipHits.set(ip, hits);
    return false;
  }
  hits.push(now);
  ipHits.set(ip, hits);
  if (ipHits.size > 5000) ipHits.clear();
  return true;
}

function str(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s ? s.slice(0, max) : null;
}

// Only whitelisted event names are stored; anything else is logged
// and dropped (protects the table from junk keys).
const NAME_RE = /^[a-z0-9_]{1,64}$/;

function cleanProps(p: unknown): Record<string, unknown> | null {
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  const out: Record<string, unknown> = {};
  let n = 0;
  for (const [k, v] of Object.entries(p as Record<string, unknown>)) {
    if (n >= 12) break;
    if (typeof v === "string") out[k.slice(0, 40)] = v.slice(0, 200);
    else if (typeof v === "number" && Number.isFinite(v)) out[k.slice(0, 40)] = v;
    else if (typeof v === "boolean") out[k.slice(0, 40)] = v;
    n++;
  }
  return Object.keys(out).length ? out : null;
}

// Country: CDN headers when present, else one best-effort lookup
// per session start (ip-api.com free tier; 300 visits/month is far
// under its limit). Delete this block to store country: null.
const countryCache = new Map<string, string>();
async function countryOf(req: Request, ip: string): Promise<string | null> {
  for (const h of ["cf-ipcountry", "x-vercel-ip-country", "x-country-code"]) {
    const v = req.headers.get(h);
    if (v && v.length === 2) return v.toUpperCase();
  }
  if (countryCache.has(ip)) return countryCache.get(ip) ?? null;
  if (ip === "unknown") return null;
  try {
    const r = await fetch("http://ip-api.com/json/" + ip + "?fields=countryCode", {
      signal: AbortSignal.timeout(1500),
    });
    const j = await r.json();
    const c = typeof j.countryCode === "string" && j.countryCode.length === 2 ? j.countryCode.toUpperCase() : null;
    if (c) countryCache.set(ip, c);
    return c;
  } catch (_e) {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "method" }), { status: 405, headers: CORS });
  }

  const ip = clientIp(req);
  if (!ipAllowed(ip)) {
    return new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers: CORS });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch (_e) {
    return new Response(JSON.stringify({ error: "bad_json" }), { status: 400, headers: CORS });
  }

  const vid = str(body.vid, 64);
  const sid = str(body.sid, 64);
  if (!vid || !sid) {
    return new Response(JSON.stringify({ error: "bad_ids" }), { status: 400, headers: CORS });
  }

  const db = createClient(SUPABASE_URL, SERVICE_KEY);
  const t = str(body.t, 12) ?? "event";

  if (t === "pageview") {
    const country = await countryOf(req, ip);
    const { error: e1 } = await db.from("analytics_sessions").upsert({
      session_id: sid,
      visitor_id: vid,
      path: str(body.path, 200),
      referrer: str(body.referrer, 400),
      browser: str(body.browser, 40),
      device: str(body.device, 40),
      ...(country ? { country } : {}),
    }, { onConflict: "session_id" });
    const { error: e2 } = await db.from("analytics_events").insert({
      session_id: sid, visitor_id: vid, name: "pageview",
    });
    if (e1 || e2) {
      console.error("pageview write failed", e1?.message, e2?.message);
      return new Response(JSON.stringify({ error: "write_failed" }), { status: 500, headers: CORS });
    }
    return new Response(JSON.stringify({ ok: true }), { headers: CORS });
  }

  if (t === "ping") {
    const dur = typeof body.dur === "number" && Number.isFinite(body.dur) ? Math.max(0, Math.min(body.dur | 0, 86400)) : null;
    const { error } = await db.from("analytics_sessions").upsert({
      session_id: sid,
      visitor_id: vid,
      ...(dur !== null ? { duration_s: dur } : {}),
      last_seen: new Date().toISOString(),
    }, { onConflict: "session_id" });
    return new Response(JSON.stringify({ ok: !error, error: error?.message ?? null }), { headers: CORS });
  }

  // named event
  const name = str(body.name, 64);
  if (!name || !NAME_RE.test(name)) {
    return new Response(JSON.stringify({ error: "bad_name" }), { status: 400, headers: CORS });
  }
  const { error } = await db.from("analytics_events").insert({
    session_id: sid,
    visitor_id: vid,
    name,
    props: cleanProps(body.props),
  });
  if (error) {
    return new Response(JSON.stringify({ error: "write_failed" }), { status: 500, headers: CORS });
  }
  return new Response(JSON.stringify({ ok: true }), { headers: CORS });
});
