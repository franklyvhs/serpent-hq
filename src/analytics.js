// ============================================================
// SERPENT HQ - self-hosted analytics beacon (replaces Plausible)
// Same API as before: window.serpentTrack(name, props).
// Sends pageviews, heartbeats (visit duration / time in game) and
// named events to the Supabase "track" Edge Function
// (supabase/functions/track). No PII: random visitor/session ids
// only, no emails, no codenames.
// Set VITE_TRACK_URL in Vercel to
//   https://<project-ref>.supabase.co/functions/v1/track
// Without it (local dev) this module is a silent no-op.
// ============================================================

const TRACK_URL = (import.meta.env && import.meta.env.VITE_TRACK_URL) || "";

function rid() {
  try {
    if (window.crypto && crypto.randomUUID) {
      return crypto.randomUUID().replace(/-/g, "").slice(0, 24);
    }
  } catch (e) {}
  return Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
}

let vid = "";
let sid = "";
try {
  vid = localStorage.getItem("serpent_vid") || "";
  if (!vid) { vid = rid(); localStorage.setItem("serpent_vid", vid); }
  sid = sessionStorage.getItem("serpent_sid") || "";
  if (!sid) { sid = rid(); sessionStorage.setItem("serpent_sid", sid); }
} catch (e) { vid = "anon"; sid = "anon"; }

function browserInfo() {
  const ua = navigator.userAgent || "";
  let b = "Other";
  if (/firefox|fxios/i.test(ua)) b = "Firefox";
  else if (/edg\//i.test(ua)) b = "Edge";
  else if (/opr\/|opera/i.test(ua)) b = "Opera";
  else if (/chrome|crios/i.test(ua)) b = "Chrome";
  else if (/safari/i.test(ua)) b = "Safari";
  let d = "Desktop";
  if (/ipad|tablet/i.test(ua)) d = "Tablet";
  else if (/android|iphone|ipod|mobile/i.test(ua)) d = "Mobile";
  return { browser: b, device: d };
}

function post(body, beacon) {
  if (!TRACK_URL) return false;
  try {
    const json = JSON.stringify(body);
    if (beacon && navigator.sendBeacon) return navigator.sendBeacon(TRACK_URL, json);
    fetch(TRACK_URL, { method: "POST", body: json, keepalive: true }).catch(() => {});
    return true;
  } catch (e) { return false; }
}

// Named events. Fired before TRACK_URL is reachable (it always is
// here, but keep the queue pattern) are buffered and retried.
const queue = [];
function track(name, props) {
  if (!name) return;
  queue.push({ t: "event", name: String(name).slice(0, 64), props: props || null });
  flush();
}
function flush() {
  if (!TRACK_URL) return;
  while (queue.length) {
    const b = queue.shift();
    b.vid = vid; b.sid = sid;
    post(b);
  }
}

// Pageview + session start
const bi = browserInfo();
post({
  t: "pageview",
  vid: vid, sid: sid,
  path: location.pathname.slice(0, 200),
  referrer: (document.referrer || "").slice(0, 400),
  browser: bi.browser, device: bi.device,
});

// Heartbeat: visit duration / time in game. Every 30s while the
// tab is visible, plus a final sendBeacon when it is hidden/closed.
const start = Date.now();
function ping(beacon) {
  post({ t: "ping", vid: vid, sid: sid, dur: Math.round((Date.now() - start) / 1000) }, beacon);
}
setInterval(() => { if (document.visibilityState === "visible") ping(false); }, 30000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") ping(true);
});
window.addEventListener("pagehide", () => ping(true));

// The API every other module already calls.
window.serpentTrack = track;
