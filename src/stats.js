// ============================================================
// SERPENT INTEL — Statistics Division (play.hacktoria.com/stats)
// Private dashboard for the self-hosted analytics. Log in with the
// same magic link as the game; the stats_data() SQL function only
// returns data for user ids whitelisted in analytics_admins.
// Win95 chrome comes free: this page imports the game's own CSS
// and lives inside #computer-overlay where it is scoped.
// ============================================================

import "./styles.css";
import "./serpent-os.css";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || "";
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || "";
const root = document.getElementById("stats-root");
const supabase = SUPABASE_URL && SUPABASE_KEY ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

// All strings coming back from the database go through this before
// innerHTML: beacon props are attacker-controllable.
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

const EXTRA_CSS = document.createElement("style");
EXTRA_CSS.textContent = [
  "body { margin: 0; background: #008080; }",
  "#stats-root { padding: 18px 0 40px; }",
  ".si-window { position: relative !important; margin: 0 auto; width: min(1140px, 96vw); }",
  ".si-win-body { overflow-y: auto; max-height: calc(100vh - 140px); padding: 10px !important; }",
  ".si-kpis { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }",
  ".si-kpi { flex: 1 1 150px; }",
  ".si-kpi .cap { display: block; }",
  ".si-kpi b { font-size: 20px; }",
  ".si-chart { display: flex; align-items: flex-end; gap: 2px; height: 120px; padding: 6px 2px 0; }",
  ".si-bar { flex: 1; background: #1084d0; min-height: 2px; }",
  ".si-bar:hover { background: #000080; }",
  ".si-cols { display: flex; flex-wrap: wrap; gap: 10px; }",
  ".si-cols > .gb { flex: 1 1 260px; }",
  ".si-table { width: 100%; border-collapse: collapse; font-size: 12px; }",
  ".si-table th { text-align: left; font-weight: normal; color: #444; border-bottom: 1px solid #888; padding: 2px 6px 2px 0; }",
  ".si-table td { padding: 2px 6px 2px 0; border-bottom: 1px solid #d4d0c8; }",
  ".si-table td.num, .si-table th.num { text-align: right; }",
  ".si-muted { color: #666; }",
].join("\n");
document.head.appendChild(EXTRA_CSS);

function winHtml(title, bodyHtml, statusHtml) {
  return '<div class="window si-window">' +
    '<div class="titlebar"><span class="t-text">' + title + '</span>' +
    '<button class="tb-btn" id="si-close" title="Sign out">✕</button></div>' +
    '<div class="win-body si-win-body">' + bodyHtml + '</div>' +
    '<div class="statusbar">' + statusHtml + '</div>' +
    '</div>';
}

function gb(cap, inner) {
  return '<div class="gb us"><span class="cap">' + cap + '</span>' + inner + '</div>';
}

function table(rows, headers) {
  const head = "<tr>" + headers.map((h) =>
    "<th" + (h.num ? ' class="num"' : "") + ">" + h.label + "</th>").join("") + "</tr>";
  const body = rows.map((r) =>
    "<tr>" + r.map((c, i) =>
      '<td' + (headers[i].num ? ' class="num"' : "") + ">" + (typeof c === "number" ? c : esc(c)) + "</td>").join("") + "</tr>").join("");
  return '<table class="si-table">' + head + body + "</table>";
}

function kpi(label, value) {
  return '<div class="gb us si-kpi"><span class="cap">' + label + "</span><b>" + esc(value) + "</b></div>";
}

function renderLogin(msg) {
  root.innerHTML = winHtml("SERPENT INTEL — AUTHENTICATION",
    gb("Restricted terminal",
      '<p class="brief">This terminal is for Statistics Division personnel only. Sign in with your SERPENT account.</p>' +
      '<div class="agent-row"><input class="field" id="si-email" type="email" placeholder="agent@hacktoria.com" autocomplete="email" /> ' +
      '<button class="btn" id="si-go">REQUEST MAGIC LINK</button></div>' +
      '<div class="login-msg" id="si-msg">' + esc(msg || "") + "</div>"),
    '<span class="sg">SERPENT INTEL.EXE</span><span class="sg">SECURE CHANNEL</span>');
  const btn = document.getElementById("si-go");
  const email = document.getElementById("si-email");
  const msgEl = document.getElementById("si-msg");
  async function go() {
    const v = (email.value || "").trim();
    if (!v) { msgEl.textContent = "Enter your email first, Agent."; return; }
    btn.disabled = true;
    const { error } = await supabase.auth.signInWithOtp({
      email: v,
      options: { emailRedirectTo: location.origin + "/stats" },
    });
    btn.disabled = false;
    msgEl.textContent = error ? "Transmission failed: " + error.message
      : "Magic link sent. Check your inbox, then return here.";
  }
  btn.addEventListener("click", go);
  email.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  document.getElementById("si-close").addEventListener("click", () => { /* nothing to sign out of */ });
}

function renderDenied() {
  root.innerHTML = winHtml("SERPENT INTEL — ACCESS DENIED",
    gb("Clearance check failed",
      '<p class="brief">Your account is not on the Statistics Division roster. If you believe this is an error, add your user id to analytics_admins.</p>' +
      '<button class="btn" id="si-out">SIGN OUT</button>'),
    '<span class="sg">STATUS: DENIED</span>');
  document.getElementById("si-out").addEventListener("click", signOut);
}

function renderData(d) {
  const k = d.kpis || {};
  const f = d.funnel_loop1 || {};
  const maxV = Math.max(1, ...(d.daily || []).map((x) => x.visitors || 0));
  const bars = (d.daily || []).map((x) =>
    '<div class="si-bar" style="height:' + Math.max(2, Math.round(100 * (x.visitors || 0) / maxV)) +
    '%" title="' + esc(x.day) + ": " + (x.visitors || 0) + ' visitors"></div>').join("");
  const pct = (a, b) => b > 0 ? Math.round(100 * a / b) + "%" : "-";

  const contracts = (d.contracts || []).slice(0, 15).map((c) =>
    [c.slug, c.viewed, c.attempts, c.solved, pct(c.solved, c.viewed)]);
  const npcs = (d.npcs || []).map((n) => [n.npc, n.talks]);
  const arcade = (d.arcade || []).map((a) => [a.game, a.started, a.submitted, a.best == null ? "-" : a.best]);
  const sources = (d.sources || []).map((s) => [s.source, s.visitors]);
  const countries = (d.countries || []).map((c) => [c.country, c.visitors]);
  const browsers = (d.browsers || []).map((b) => [b.browser, b.visitors]);
  const events = (d.events || []).map((e) => [e.name, e.total]);

  const body =
    '<div class="si-kpis">' +
    kpi("Visitors (28d)", k.visitors ?? "-") +
    kpi("Visits (28d)", k.visits ?? "-") +
    kpi("Pageviews", k.pageviews ?? "-") +
    kpi("Views / Visit", k.visits ? (k.pageviews / k.visits).toFixed(2) : "-") +
    kpi("Bounce Rate", k.bounce_pct == null ? "-" : k.bounce_pct + "%") +
    kpi("Avg Duration", k.avg_duration == null ? "-" : k.avg_duration + "s") +
    "</div>" +
    gb("Visitors — last 28 days", '<div class="si-chart">' + bars + "</div>") +
    gb("Gameplay Loop 1 (sessions: console → viewed → solved)",
      table([
        ["Opened the computer", f.opened ?? 0, "100%"],
        ["Viewed a contract", f.viewed ?? 0, pct(f.viewed, f.opened)],
        ["Solved a contract", f.solved ?? 0, pct(f.solved, f.viewed)],
      ], [{label:"Step"},{label:"Sessions",num:true},{label:"Conversion",num:true}])) +
    '<div class="si-cols">' +
    gb("Contracts (28d)", table(contracts, [{label:"Slug"},{label:"Viewed",num:true},{label:"Tries",num:true},{label:"Solved",num:true},{label:"Rate",num:true}])) +
    gb("Traffic sources", table(sources, [{label:"Source"},{label:"Visitors",num:true}])) +
    gb("Countries", table(countries, [{label:"Country"},{label:"Visitors",num:true}])) +
    gb("Browsers", table(browsers, [{label:"Browser"},{label:"Visitors",num:true}])) +
    gb("NPC conversations", table(npcs, [{label:"NPC"},{label:"Talks",num:true}])) +
    gb("Arcade (28d)", table(arcade, [{label:"Game"},{label:"Started",num:true},{label:"Filed",num:true},{label:"Best",num:true}])) +
    gb("Top events (28d)", table(events, [{label:"Event"},{label:"Total",num:true}])) +
    "</div>";

  root.innerHTML = winHtml("SERPENT INTEL.EXE — Statistics Division", body,
    '<span class="sg">LAST UPDATE: ' + new Date().toLocaleTimeString() + "</span>" +
    '<button class="btn" id="si-refresh" style="margin:0 6px">REFRESH</button>' +
    '<span class="sg">AUTO 60s</span><span class="sg" style="float:right">CLASSIFIED</span>');
  document.getElementById("si-refresh").addEventListener("click", load);
  document.getElementById("si-close").addEventListener("click", signOut);
}

async function signOut() {
  if (supabase) await supabase.auth.signOut();
  renderLogin("Signed out. The walls have ears, Agent.");
}

let loading = false;
async function load() {
  if (!supabase || loading) return;
  loading = true;
  try {
    const { data: sess } = await supabase.auth.getSession();
    if (!sess || !sess.session) { renderLogin(); return; }
    const { data, error } = await supabase.rpc("stats_data");
    if (error) { renderLogin("Connection error: " + error.message); return; }
    if (data && data.error === "forbidden") { renderDenied(); return; }
    if (!data) { renderLogin("No data returned."); return; }
    renderData(data);
  } finally {
    loading = false;
  }
}

if (!supabase) {
  root.innerHTML = winHtml("SERPENT INTEL — OFFLINE",
    gb("Not configured", '<p class="brief">Supabase environment variables are not set on this deployment.</p>'),
    '<span class="sg">DEV</span>');
} else {
  load();
  setInterval(load, 60000);
  supabase.auth.onAuthStateChange(() => load());
}
