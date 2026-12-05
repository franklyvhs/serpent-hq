// ============================================================
// SERPENT HQ — v0.5 (a Hacktoria game)
// Fullscreen cover-crop presentation: the canvas fills the browser,
// integer camera zoom, camera snaps at map edges (no black bars).
// M3b: world comes from a Tiled JSON map (public/assets/maps/),
// rendered by KAPLAY at 16px tiles, fullscreen cover-crop.
// DOM still owns the console modal, auth and HUD.
// ============================================================

import kaplay from "kaplay";
import { createClient } from "@supabase/supabase-js";
import { loadTiled, TiledWorld, Vec } from "./tiled";

interface Contract {
  slug: string;
  emoji: string;
  title: string;
  discipline: string;
  difficulty: "Easy" | "Medium" | "Hard";
  points: number;
  brief: string;
  hint: string;
  /** Notion import: up to 3 progressive hints (falls back to `hint`) */
  hints?: string[];
  /** Notion import: downloadable starting materials (pCloud links) */
  materials?: { name: string; label?: string; url: string }[];
  /** Notion import: how the answer should be formatted, shown above the input */
  answerInstruction?: string;
}

// ---------- DOM ----------
const canvas = document.getElementById("game") as HTMLCanvasElement;
const promptEl = document.getElementById("prompt")!;
const modal = document.getElementById("console-modal")!;
const listEl = document.getElementById("contract-list")!;
const detailEl = document.getElementById("contract-detail")!;
const leaderboardEl = document.getElementById("leaderboard") as HTMLElement;
const leaderboardList = document.getElementById("leaderboard-list")!;
const agentIdEl = document.getElementById("agent-id") as HTMLElement;
// The HUD no longer shows the score; this shim keeps the running
// score in memory (scoreboard reads it from Supabase anyway).
const scoreEl: { textContent: string } = { textContent: "0 pts" };
// The HUD no longer shows the player name; this shim keeps the
// current codename in memory for score submission (getCodename).
const agentEl: { textContent: string } = { textContent: "Special Agent K" };
const authOverlay = document.getElementById("auth-overlay")!;
const authStatus = document.getElementById("auth-status")!;
const authEmail = document.getElementById("auth-email") as HTMLInputElement;
const authBtn = document.getElementById("auth-btn") as HTMLElement;
const codenameInput = document.getElementById("codename-input") as HTMLInputElement;
const codenameSave = document.getElementById("codename-save") as HTMLElement;
const codenameFeedback = document.getElementById("codename-feedback") as HTMLElement;
// First-login callsign prompt (shown before the orientation welcome)
const callsignOverlay = document.getElementById("callsign-overlay")!;
const callsignInput = document.getElementById("callsign-input") as HTMLInputElement;
const callsignSave = document.getElementById("callsign-save") as HTMLButtonElement;
const callsignFeedback = document.getElementById("callsign-feedback") as HTMLElement;
let callsignOpen = false;
const logoutBtn = document.getElementById("logout-btn") as HTMLElement;
const tabs = Array.from(document.querySelectorAll("#console-tabs .tab")) as HTMLElement[];
const loadingEl = document.getElementById("loading-overlay")!;
const welcomeEl = document.getElementById("welcome-overlay")!;
const welcomeOk = document.getElementById("welcome-ok") as HTMLButtonElement;

// ---------- kaplay ----------
// The canvas fills the browser window (see index.html); cover-crop
// camera below keeps the map covering the whole screen.

// Chromium-on-macOS present-path tuning (Frank's MacBook lag hunt, Dec 2):
// kaplay creates the WebGL context with alpha:true (forces Chromium to
// composite the canvas as a transparent layer over the page) and
// preserveDrawingBuffer:true (forces an extra full-frame drawing-buffer
// preserve/copy every frame). We paint a fully opaque background every
// frame, so alpha:false is visually identical and lets Chromium take the
// cheaper opaque-canvas present path, and preserveDrawingBuffer:false
// drops the per-frame copy (k.screenshot is never used; the toDataURL
// calls in tiled.ts are on 2D bake canvases, unaffected).
// ?gllegacy=1 restores kaplay's stock context attributes.
try {
  const glLegacy = new URLSearchParams(location.search).get("gllegacy") === "1";
  const origGetContext = canvas.getContext.bind(canvas);
  const patchedGetContext: typeof canvas.getContext = (type, attrs) => {
    if (typeof type === "string" && type.startsWith("webgl")) {
      return origGetContext(type, glLegacy ? attrs : { ...attrs, alpha: false, preserveDrawingBuffer: false });
    }
    return origGetContext(type, attrs);
  };
  canvas.getContext = patchedGetContext;
} catch {}

const k = kaplay({
  // No fixed width/height: the canvas fills the browser window and
  // KAPLAY keeps the render resolution in sync on resize (onResize).
  canvas,
  background: [5, 8, 15],
  crisp: true,
  global: false,
  debug: false,
  // PERF: render at DPR 1, not the device's full Retina density.
  // Chromium on macOS (Skia Graphite era) composites WebGL canvases
  // extremely slowly at full DPR — 4x the pixels = "beyond
  // unplayable" on MacBooks, while Firefox flies. At our integer
  // camera zoom with crisp:true the upscaled pixels look the same,
  // so this is a free 4x frame-cost cut on Retina screens.
  // Set localStorage serpent_hd=1 to force full device pixel ratio.
  // A/B toggles via URL params (devtools-free testing on the MacBook):
  //   ?hd=1        -> full Retina DPR (also localStorage serpent_hd=1)
  //   ?smoothcam=1 -> sub-pixel camera (skip the world-pixel snapping)
  //   ?dpr=N       -> render at a specific device pixel ratio
  pixelDensity:
    ((): number => {
      try {
        const q = new URLSearchParams(location.search);
        if (localStorage.getItem("serpent_hd") === "1") return window.devicePixelRatio || 1;
        if (q.get("hd") === "1") return window.devicePixelRatio || 1;
        const dpr = parseFloat(q.get("dpr") || "");
        if (Number.isFinite(dpr) && dpr >= 0.5) return dpr;
      } catch {}
      return 1;
    })(),
});

// (Dec 4) The Chromium-on-macos compositor "kick" workaround that used
// to live here (nudge canvas CSS width +1px, re-kick on tab visibility)
// was removed: the 1px canvas jiggle it caused while standing still
// looked worse than the present-latency it fixed, and Frank confirmed
// the game runs fine without it. If macOS present-jank ever comes back
// (Chromium bug 485267832), resurrect it from git history.

const PLAYER_SPEED = 80; // px per second (16px tiles)
const PLAYER_HALF_W = 6; // collision box half-width at foot level
const INTERACT_RANGE = 22; // px
const AUTO_CLOSE_DIST = 40; // px: open doors auto-close once the player is this far from the doorway

let world: TiledWorld;
const player = { x: 0, y: 0 }; // px
let playerObj: any;
let idleObj: any;
let consolePos: Vec = { x: 0, y: 0 }; // legacy spot ref (kept for compatibility)
let facing: "right" | "up" | "left" | "down" = "down";
let walkTimer = 0; // seconds, drives the manual walk animation
let idleTimer = 0; // seconds, drives the idle sway while standing
const range = (n: number) => Array.from({ length: n }, (_i) => _i);
// Special Agent K is one whole-set sheet from the LimeZu Character Generator
// (serpent_agent_k.png, 896x640 = 56x20 slices of 16x32). Row 0 is the
// static band (frames 0-3: right/up/left/down), row 1 the idle sway,
// row 2 the walk cycle. Inside an animation band, frames group by
// direction, six frames each, order right/up/left/down; frame 0 of each
// idle direction doubles as the standing pose.
const ANIM_FRAME: Record<string, number> = { right: 0, up: 6, left: 12, down: 18 };
const IDLE_ROW = 1 * 56; // slice index where the idle band starts
const WALK_ROW = 2 * 56; // slice index where the walk band starts
// Sitting bands. The generator's sit exports do NOT follow the usual
// right/up/left/down frame layout: each band only ships two frame
// groups (0-5 and 6-11), so sitting direction maps to whichever group
// exists. Bands 4/5 are mirrored side profiles (east/west); band 6
// carries two distinct near-symmetric views (front/back candidate).
const SIT_BAND: Record<number, number> = { 1: 4 * 56, 2: 5 * 56, 3: 6 * 56 };
const SIT_FRAME: Record<string, number> = { right: 0, down: 0, left: 6, up: 6 };
// Phone pose: band 6 is drawn facing the camera only (all 12 frames
// silhouette-match the south standing pose); frame group is the whole
// band as one 12-frame glance-down-at-phone loop.
const PHONE_ROW = 6 * 56;
// Punch pose: band 18 of the whole-set sheet (band 19 is the take-damage band), same generator layout as
// walk/idle (right/up/left/down, six frames each), frame 0 = neutral
// guard stance, frames 3-4 extended punches. Frank's authoritative row map
// (Dec 4): sheet row 14 = punching/boxing, cols 0-5 = right-facing. Bands
// 18/17 turned out to be the notepad/letter rows (read as "remote control").
const PUNCH_ROW = 13 * 56;
const PUNCH_FPS = 8; // punch animation, frames per second
// Fixed right-facing jab loop from band 13 (guard stance, extended hits).
const PUNCH_FRAMES = [13 * 56, 13 * 56 + 1, 13 * 56 + 2, 13 * 56 + 3, 13 * 56 + 4, 13 * 56 + 5];
const WALK_FPS = 10; // walk animation, frames per second
const IDLE_FPS = 4;  // idle sway, frames per second

// ---------- generic interactables ----------
// Any named point object in the map's "Objects" layer can become an
// interactable: give it an entry here (label + behavior).
interface Hotspot { name: string; x: number; y: number; }
let hotspots: Hotspot[] = [];
let toastActive = false;
let toastUntil = 0;

function toast(msg: string) {
  promptEl.textContent = msg;
  promptEl.classList.add("notice");
  promptEl.classList.remove("hidden");
  toastActive = true;
  toastUntil = performance.now() + 3200;
}

// Proximity hints ("[E] Talk to...") reuse the same chip minus the
// notice accent.
function setPrompt(msg: string) {
  promptEl.classList.remove("notice");
  promptEl.textContent = msg;
  promptEl.classList.remove("hidden");
}

// ---------- SERPENT OS desk computer (src/computer.js) ----------
// The computer overlay dispatches "serpent-computer" events so the
// game loop can pause movement while the player sits at the desk.
let computerOpen = false;
window.addEventListener("serpent-computer", ((e: CustomEvent) => {
  computerOpen = !!e.detail?.open;
  if (computerOpen) for (const kk of Object.keys(keys)) keys[kk] = false;
}) as EventListener);

// The in-world whiteboard overlay pauses movement the same way.
let whiteboardOpen = false;
window.addEventListener("serpent-whiteboard", ((e: CustomEvent) => {
  whiteboardOpen = !!e.detail?.open;
  if (whiteboardOpen) for (const kk of Object.keys(keys)) keys[kk] = false;
}) as EventListener);

// The arcade machine overlay (SNAKELOR.EXE, src/arcade.js) same again.
let arcadeOpen = false;
window.addEventListener("serpent-arcade", ((e: CustomEvent) => {
  arcadeOpen = !!e.detail?.open;
  if (arcadeOpen) for (const kk of Object.keys(keys)) keys[kk] = false;
}) as EventListener);

// The personnel filing cabinet (src/personnel.js) pauses movement too.
let personnelOpen = false;
window.addEventListener("serpent-personnel", ((e: CustomEvent) => {
  personnelOpen = !!e.detail?.open;
  if (personnelOpen) for (const kk of Object.keys(keys)) keys[kk] = false;
}) as EventListener);

const INTERACTABLES: Record<string, { label: string; action: () => void }> = {
  "contract-console": {
    label: "Special Agent K's computer",
    action: () => {
      // not signed in: bring the sign-in screen up instead of doing nothing
      if (supabase && !userId) authOverlay.classList.remove("hidden");
      else (window as any).SERPENT_COMPUTER?.open();
    },
  },
  "arcade-machine": {
    label: "Arcade machine",
    action: () => (window as any).SNAKELOR?.open(),
  },
  "personnel-file": {
    label: "Personnel files",
    action: () => (window as any).PERSONNEL?.open(),
  },
  "notice-board": {
    label: "HQ notice board",
    action: () => (window as any).WHITEBOARD?.open(),
  },
  "coffee-machine": {
    label: "Coffee machine",
    action: () => toast("The machine sputters to life. Morale restored. Back to work, Agent."),
  },
  "radio": {
    label: "Radio",
    action: () => {
      // src/radio.js: E toggles the HQ radio. Ambient music (constant
      // volume, whole map); plays /assets/audio/radio-loop.mp3 if Frank
      // drops one in, otherwise the built-in WebAudio synth vamp.
      const on = (window as any).SERPENT_RADIO?.toggle?.();
      window.serpentTrack?.("radio_toggled", { state: on ? "on" : "off" });
      toast(on
        ? "The radio crackles to life. Morale Division thanks you for your cooperation."
        : "The radio clicks off. Suspiciously quiet in here, Agent.");
    },
  },
};

// Hotspot name lookup: exact entries first; any extra machine named
// "arcade-machine-<n>" on the map runs SNAKELOR like the original, so
// new arcade props only need a Tiled point object, no code change.
function interactableDef(name: string): { label: string; action: () => void } | undefined {
  if (INTERACTABLES[name]) return INTERACTABLES[name];
  if (name.startsWith("arcade-machine")) return INTERACTABLES["arcade-machine"];
  // Personnel cabinets: any "personnel-file" / "personnel-file-<n>"
  // point object opens the same filing window.
  if (name.startsWith("personnel-file")) return INTERACTABLES["personnel-file"];
  // Radios: every "radio" / "radio-<n>" point object toggles the SAME
  // player (one shared broadcast across HQ), so multiple radios on the
  // map all control the one radio stream.
  if (name === "radio" || name.startsWith("radio-")) return INTERACTABLES["radio"];
  return undefined;
}

function nearestInteractable(): { spot: Hotspot; def: { label: string; action: () => void } } | null {
  let best: { spot: Hotspot; def: { label: string; action: () => void } } | null = null;
  let bestD = INTERACT_RANGE;
  for (const spot of hotspots) {
    const def = interactableDef(spot.name);
    if (!def) continue;
    const d = Math.max(Math.abs(player.x - spot.x), Math.abs(player.y - spot.y));
    if (d <= bestD) { bestD = d; best = { spot, def }; }
  }
  return best;
}

// ---------- NPCs ----------
// The cast lives in public/content/npcs.json (Frank edits it there);
// each NPC is placed via a Tiled point object named "npc-<id>" on the
// map's "Objects" layer (a plain x/y in the JSON works as a fallback).
// Sprites follow the same whole-set export pattern as Special Agent K
// (896x640 = 56x20 slices of 16x32, band order verified Nov 21).
// Until a sprite PNG exists at the configured path the NPC renders as
// a colored placeholder block with a name tag, so the cast can be
// walked, talked to and debugged before Frank drops the art in.
interface NpcDef {
  id: string;
  name: string;
  sprite?: string;
  color?: number[];
  x?: number;
  y?: number;
  wander?: boolean;
  wanderRadius?: number;
  speed?: number;
  // pixel nudges on top of the Tiled spot: handy for depth sorting
  // (e.g. a desk sitter a few px south of the seat so the desk edge
  // and chair backrest layer correctly)
  dx?: number;
  dy?: number;
  // render-depth lift in px, added to the sprite's z on top of py. Needed
  // for seated NPCs: a correctly seated sprite always sorts BELOW its
  // chair/couch cushion art (the cushion's map row is south of the seat),
  // so without this the character reads as sitting on the floor BEHIND
  // the chair.
  zBias?: number;
  // "hidden": true = render nothing: the character is authored as map
  // art (e.g. an animated Tiled sprite on its own layer) and this NPC
  // exists only as an invisible E-talk dialogue trigger at its spot.
  // All other NPC features (wander, sprites, sit, dx/dy) keep working
  // for NPCs that don't set this.
  hidden?: boolean;
  // "punch": true = play the 6-frame punch cycle (band 19) in place,
  // facing whichever way "face" set (Amir's boxing bag).
  punch?: boolean;
  // "treadmill": true = play the walk cycle in place without moving
  // (Mikko's treadmill), facing whichever way "face" set.
  treadmill?: boolean;
  // "phone": true = standing, facing the player, checking the phone
  // (band 6 of the whole-set sheet, 12-frame glance loop)
  phone?: boolean;
  // "sit": true = sit pose 1, 2 = sit pose 2 (never wanders; frame 0 of
  // the sit band is the resting pose). "face" sets initial facing.
  sit?: boolean | number;
  face?: "down" | "up" | "left" | "right";
  dialogue: string[];
  // Optional conversation topics shown after the opening lines (like a
  // mini FAQ). Each topic is a clickable/number-key choice; the NPC's
  // reply plays like normal dialogue, then the topics come back so the
  // player can keep asking (Esc ends the conversation).
  choices?: { label: string; reply: string[] }[];
}
interface Npc extends NpcDef {
  hx: number; hy: number; // home position
  px: number; py: number; // current position
  fx: number; fy: number; // facing vector (one axis dominant)
  state: "idle" | "walk";
  timer: number;
  tx: number; ty: number; // walk target
  walkObj: any;
  idleObj: any;
  tagObj: any | null;
  hasSheet: boolean;
  animTimer: number;
}
const npcs: Npc[] = [];
let npcDefs: NpcDef[] = [];

// Dialogue box (DOM, SERPENT OS chrome; built here, styled in
// serpent-os.css).
const dialogueEl = document.createElement("div");
dialogueEl.id = "npc-dialogue";
dialogueEl.className = "hidden";
dialogueEl.innerHTML =
  '<div class="nd-name"></div><div class="nd-text"></div>' +
  '<div class="nd-choices hidden"></div>' +
  '<div class="nd-hint">[E] next · [Esc] end conversation</div>';
document.body.appendChild(dialogueEl);
const dlgName = dialogueEl.querySelector(".nd-name") as HTMLElement;
const dlgText = dialogueEl.querySelector(".nd-text") as HTMLElement;
const dlgChoices = dialogueEl.querySelector(".nd-choices") as HTMLElement;
const dlgHint = dialogueEl.querySelector(".nd-hint") as HTMLElement;
let dialogueOpen = false;
let dialogueNpc: Npc | null = null;
let dialogueLine = 0;
let dialogueLines: string[] = []; // current queue being played
let dialogueMode: "lines" | "choices" = "lines";

const DLG_HINT_LINES = "[E] next · [Esc] end conversation";

function hideChoices() {
  dlgChoices.classList.add("hidden");
  dlgChoices.innerHTML = "";
}

function showChoices() {
  if (!dialogueNpc || !dialogueNpc.choices?.length) { closeDialogue(); return; }
  dialogueMode = "choices";
  hideChoices();
  for (let i = 0; i < dialogueNpc.choices.length; i++) {
    const c = dialogueNpc.choices[i];
    const btn = document.createElement("button");
    btn.className = "nd-choice";
    btn.type = "button";
    btn.textContent = (i + 1) + ". " + c.label;
    btn.addEventListener("click", () => pickChoice(i));
    dlgChoices.appendChild(btn);
  }
  dlgChoices.classList.remove("hidden");
  dlgHint.textContent = "[1-" + dialogueNpc.choices.length + "] or click a topic · [Esc] end conversation";
}

function pickChoice(i: number) {
  if (!dialogueNpc?.choices?.[i]) return;
  dialogueLines = dialogueNpc.choices[i].reply.length
    ? dialogueNpc.choices[i].reply
    : ["..."];
  dialogueLine = 0;
  dialogueMode = "lines";
  hideChoices();
  dlgHint.textContent = DLG_HINT_LINES;
  dlgText.textContent = dialogueLines[0];
}

function openDialogue(npc: Npc) {
  dialogueNpc = npc;
  dialogueOpen = true;
  window.serpentTrack?.("npc_talked", { npc: npc.id });
  dlgName.textContent = npc.name;
  hideChoices();
  dlgHint.textContent = DLG_HINT_LINES;
  dialogueLines = npc.dialogue ?? [];
  dialogueLine = 0;
  if (dialogueLines.length) {
    dialogueMode = "lines";
    dlgText.textContent = dialogueLines[0];
  } else if (npc.choices?.length) {
    dlgText.textContent = "";
    showChoices();
  } else {
    dlgText.textContent = "...";
    dialogueMode = "lines";
  }
  dialogueEl.classList.remove("hidden");
}

function advanceDialogue() {
  if (!dialogueNpc) return;
  if (dialogueMode === "choices") return; // waiting for a topic pick
  dialogueLine++;
  if (dialogueLine < dialogueLines.length) {
    dlgText.textContent = dialogueLines[dialogueLine];
    return;
  }
  // lines finished: offer topics again if there are any, else close
  if (dialogueNpc.choices?.length) showChoices();
  else closeDialogue();
}

function closeDialogue() {
  dialogueOpen = false;
  dialogueNpc = null;
  dialogueMode = "lines";
  hideChoices();
  dialogueEl.classList.add("hidden");
}

function nearestNpc(): Npc | null {
  let best: Npc | null = null;
  let bestD = INTERACT_RANGE;
  for (const npc of npcs) {
    const d = Math.max(Math.abs(player.x - npc.px), Math.abs(player.y - npc.py));
    if (d <= bestD) { bestD = d; best = npc; }
  }
  return best;
}

async function spriteExists(url: string): Promise<boolean> {
  try { const r = await fetch(url, { method: "HEAD" }); return r.ok; } catch { return false; }
}

async function spawnNpcs() {
  // cast definitions from public/content/npcs.json
  try {
    const res = await fetch("/content/npcs.json");
    if (res.ok) npcDefs = await res.json();
  } catch { /* no cast file: world still loads */ }
  for (const def of npcDefs) {
    // placement: Tiled point object "npc-<id>" wins, else JSON x/y
    const spot = world.objects.find((o) => o.name === "npc-" + def.id);
    // A 16x16 Tiled object covers a cell: the object's x/y is its top-left,
    // so feet anchor at the BOTTOM of the rect, but x stays as-authored
    // (Frank places the object origin where the character should stand).
    const startX = spot ? spot.x : def.x;
    const startY = spot ? spot.y + (spot.height || 0) : def.y;
    if (startX === undefined || startY === undefined) {
      console.warn("NPC skipped (no position): add a Tiled object named npc-" + def.id);
      continue;
    }
    // optional pixel nudge from the JSON (dx/dy)
    const spawnX = startX + (def.dx ?? 0);
    const spawnY = startY + (def.dy ?? 0);
    const npc: Npc = {
      ...def,
      hx: spawnX, hy: spawnY,
      px: spawnX, py: spawnY,
      fx: 0, fy: 1, // default facing down
      state: "idle",
      timer: 1 + Math.random() * 3,
      tx: spawnX, ty: spawnY,
      walkObj: null, idleObj: null, tagObj: null,
      hasSheet: false,
      animTimer: 0,
    };
    // initial facing from the JSON (default down)
    if (def.face === "up") { npc.fx = 0; npc.fy = -1; }
    else if (def.face === "left") { npc.fx = -1; npc.fy = 0; }
    else if (def.face === "right") { npc.fx = 1; npc.fy = 0; }
    // hidden NPCs are pure dialogue triggers: map art plays the character
    if (def.hidden) { npcs.push(npc); continue; }
    // sprite: whole-set sheet if the PNG exists, else placeholder block
    if (def.sprite && (await spriteExists(def.sprite))) {
      try {
        await k.loadSprite("npc-" + def.id, def.sprite, { sliceX: 56, sliceY: 20 });
        npc.hasSheet = true;
      } catch { /* fall through to placeholder */ }
    }
    const col = def.color ?? [200, 200, 200];
    const zBias = def.zBias ?? 0;
    if (npc.hasSheet) {
      npc.walkObj = k.add([
        k.pos(npc.px, npc.py),
        k.sprite("npc-" + def.id, { frame: WALK_ROW + ANIM_FRAME.down }),
        k.anchor("bot"),
        k.z(npc.py + zBias),
      ]);
      npc.idleObj = k.add([
        k.pos(npc.px, npc.py),
        k.sprite("npc-" + def.id, { frame: IDLE_ROW + ANIM_FRAME.down }),
        k.anchor("bot"),
        k.z(npc.py),
      ]);
      npc.walkObj.hidden = true;
    } else {
      npc.walkObj = k.add([
        k.pos(npc.px, npc.py),
        k.rect(12, 22),
        k.color(col[0], col[1], col[2]),
        k.anchor("bot"),
        k.opacity(0.9),
      ]);
      npc.tagObj = k.add([
        k.pos(npc.px, npc.py - 26),
        k.text(def.name, { size: 8 }),
        k.color(255, 255, 255),
        k.anchor("bot"),
      ]);
    }
    npcs.push(npc);
  }
}

function npcSolidAt(px: number, py: number): boolean {
  return solidAt(px, py);
}

function updateNpcs(dt: number) {
  for (const npc of npcs) {
    if (npc.state === "idle") {
      npc.animTimer += dt; // drives idle/sit sway frames
      npc.timer -= dt;
      if (npc.timer <= 0) {
        if (npc.wander && !npc.sit) {
          // pick a reachable target within the wander radius of home
          const r = npc.wanderRadius ?? 40;
          for (let tries = 0; tries < 6; tries++) {
            const ang = Math.random() * Math.PI * 2;
            const dist = 8 + Math.random() * r;
            const tx = npc.hx + Math.cos(ang) * dist;
            const ty = npc.hy + Math.sin(ang) * dist;
            if (!npcSolidAt(tx, ty)) { npc.tx = tx; npc.ty = ty; npc.state = "walk"; break; }
          }
        }
        npc.timer = 1.5 + Math.random() * 3.5;
      }
    } else {
      // walk toward the target, one axis at a time (like the player)
      const spd = npc.speed ?? 36;
      const dx = npc.tx - npc.px;
      const dy = npc.ty - npc.py;
      if (Math.abs(dx) < 1.5 && Math.abs(dy) < 1.5) {
        npc.px = npc.tx; npc.py = npc.ty;
        npc.state = "idle";
        npc.timer = 1.5 + Math.random() * 3.5;
      } else {
        let moved = false;
        const stepX = Math.abs(dx) > 1.5 ? Math.sign(dx) * spd * dt : 0;
        const stepY = Math.abs(dy) > 1.5 ? Math.sign(dy) * spd * dt : 0;
        if (stepX && !npcSolidAt(npc.px + stepX, npc.py)) { npc.px += stepX; moved = true; }
        if (stepY && !npcSolidAt(npc.px, npc.py + stepY)) { npc.py += stepY; moved = true; }
        if (!moved) {
          // stuck against furniture: give up and idle for a bit
          npc.state = "idle";
          npc.timer = 1 + Math.random() * 2;
        } else {
          if (Math.abs(dx) > Math.abs(dy)) { npc.fx = Math.sign(dx); npc.fy = 0; }
          else { npc.fx = 0; npc.fy = Math.sign(dy); }
          npc.animTimer += dt;
        }
      }
    }
    // render
    if (npc.walkObj) { npc.walkObj.pos.x = npc.px; npc.walkObj.pos.y = npc.py; npc.walkObj.z = npc.py + (npc.zBias ?? 0); }
    if (npc.idleObj) { npc.idleObj.pos.x = npc.px; npc.idleObj.pos.y = npc.py; npc.idleObj.z = npc.py + (npc.zBias ?? 0); }
    if (npc.tagObj) { npc.tagObj.pos.x = npc.px; npc.tagObj.pos.y = npc.py - 26; }
    if (npc.hasSheet && npc.idleObj && npc.walkObj) {
      const dirName = npc.fx === 1 ? "right" : npc.fx === -1 ? "left" : npc.fy === -1 ? "up" : "down";
      if (npc.state === "walk") {
        npc.idleObj.hidden = true;
        npc.walkObj.hidden = false;
        npc.walkObj.frame = WALK_ROW + ANIM_FRAME[dirName] + (Math.floor(npc.animTimer * 8) % 6);
      } else {
        npc.walkObj.hidden = true;
        npc.idleObj.hidden = false;
        if (npc.punch) {
          // fixed jab loop (see PUNCH_FRAMES)
          npc.idleObj.frame = PUNCH_FRAMES[Math.floor(npc.animTimer * PUNCH_FPS) % PUNCH_FRAMES.length];
        } else if (npc.treadmill) {
          // walk cycle played in place: the character "runs" on a
          // treadmill (or similar) facing whichever way "face" set
          npc.idleObj.frame = WALK_ROW + ANIM_FRAME[dirName] + (Math.floor(npc.animTimer * WALK_FPS) % 6);
        } else if (npc.phone) {
          // one 12-frame loop, drawn facing the camera regardless of "face"
          npc.idleObj.frame = PHONE_ROW + (Math.floor(npc.animTimer * IDLE_FPS) % 12);
        } else {
          const band = typeof npc.sit === "number" ? npc.sit : 1;
          const poseRow = npc.sit ? (SIT_BAND[band] ?? SIT_BAND[1]) : IDLE_ROW;
          const dirFrame = npc.sit ? SIT_FRAME[dirName] : ANIM_FRAME[dirName];
          npc.idleObj.frame = poseRow + dirFrame + (Math.floor(npc.animTimer * IDLE_FPS) % 6);
        }
      }
    }
  }
}

// ---------- doors ----------
// A door = closed art tiles on the map layer "Doors" + optional open
// art on "DoorsOpen" (same cells) + a rectangle object "door-<id>" on
// "Objects" covering its cells. E toggles: swap art + toggle the
// Collision cells under the door region.
interface Door {
  name: string;
  x: number; y: number; w: number; h: number; // region in px
  cells: { tx: number; ty: number; orig: number }[]; // original solid values
  closedTiles: { obj: any }[];
  openTiles: { obj: any }[];
  animTiles: DoorAnimTile[]; // animated tiles inside the region (E-driven)
  open: boolean;
}
// An animated tile captured by a door region plays its Tiled animation
// ON DEMAND instead of looping: opening plays frames 0..mid and holds
// there (mid = halfway frame of a symmetric open/close sheet), closing
// plays mid..end and wraps back to frame 0.
interface DoorAnimTile {
  obj: any;
  frames: number[];
  durations: number[];
  mid: number;        // index of the "fully open" frame
  seq: number[] | null; // frame indices left to play (null = idle)
  si: number;         // current index inside seq
  t: number;         // ms elapsed on the current frame
}
let doors: Door[] = [];

function initDoors() {
  const doorTiles = world.tilesByLayer["Doors"] ?? [];
  const openTiles = world.tilesByLayer["DoorsOpen"] ?? [];
  for (const o of world.objects) {
    if (!o.name.startsWith("door-")) continue;
    const w = o.width > 0 ? o.width : world.tile;
    const h = o.height > 0 ? o.height : world.tile;
    const x0 = Math.floor(o.x / world.tile);
    const y0 = Math.floor(o.y / world.tile);
    const x1 = Math.ceil((o.x + w) / world.tile);
    const y1 = Math.ceil((o.y + h) / world.tile);
    // Which ART belongs to this door: anything painted in the
    // rectangle's cell range.
    const inRegion = (t: { tx: number; ty: number }) =>
      t.tx >= x0 && t.tx < x1 && t.ty >= y0 && t.ty < y1;
    // WHICH CELLS the door owns and toggles. Door rects are often
    // drawn un-snapped (e.g. a 32px door rect starting 7px inside the
    // wall), so "every cell the rect touches" swallows the wall NEXT
    // TO the doorway: opening the door made that wall walkable.
    // Instead the door owns (1) cells FULLY inside the rect and
    // (2) every cell its own art covers — an oversized tile is
    // anchored bottom-left of its painted cell and spills right/up.
    const owned = new Set<number>();
    const own = (tx: number, ty: number) => {
      if (tx < 0 || ty < 0 || tx >= world.mapW || ty >= world.mapH) return;
      owned.add(ty * world.mapW + tx);
    };
    for (let ty = y0; ty < y1; ty++) {
      for (let tx = x0; tx < x1; tx++) {
        const cx = tx * world.tile;
        const cy = ty * world.tile;
        if (
          cx >= o.x && cx + world.tile <= o.x + w &&
          cy >= o.y && cy + world.tile <= o.y + h
        ) own(tx, ty);
      }
    }
    const ownArt = (t: { tx: number; ty: number; w?: number; h?: number }) => {
      const aw = Math.max(1, Math.ceil((t.w ?? world.tile) / world.tile));
      const ah = Math.max(1, Math.ceil((t.h ?? world.tile) / world.tile));
      for (let dy = 0; dy < ah; dy++) {
        for (let dx = 0; dx < aw; dx++) own(t.tx + dx, t.ty - dy);
      }
    };
    const ownedClosedTiles = doorTiles.filter((t) => inRegion(t)).map((t) => ({ obj: t.obj }));
    const ownedOpenTiles = openTiles.filter((t) => inRegion(t)).map((t) => ({ obj: t.obj }));
    for (const t of doorTiles) if (inRegion(t)) ownArt(t);
    for (const t of openTiles) if (inRegion(t)) ownArt(t);
    // animated tiles inside the region become part of this door: they
    // stop looping and are stepped by toggleDoor instead. Take them out
    // of world.animatedTiles so the always-on player leaves them alone.
    const animTiles: DoorAnimTile[] = [];
    for (let i = world.animatedTiles.length - 1; i >= 0; i--) {
      const at = world.animatedTiles[i];
      if (!inRegion(at)) continue;
      const mid = Math.floor(at.frames.length / 2);
      at.obj.frame = at.frames[0];
      animTiles.push({ obj: at.obj, frames: at.frames, durations: at.durations, mid, seq: null, si: 0, t: 0 });
      ownArt(at);
      world.animatedTiles.splice(i, 1);
    }
    let cells: { tx: number; ty: number; orig: number }[] = [];
    for (const idx of Array.from(owned).sort((a, b) => a - b)) {
      cells.push({ tx: idx % world.mapW, ty: Math.floor(idx / world.mapW), orig: world.solid[idx] });
    }
    if (!cells.length) {
      // no art and nothing fully covered: fall back to every touched
      // cell so a mis-painted door still functions (the warning below
      // fires for the missing art).
      for (let ty = y0; ty < y1; ty++) {
        for (let tx = x0; tx < x1; tx++) {
          if (tx < 0 || ty < 0 || tx >= world.mapW || ty >= world.mapH) continue;
          cells.push({ tx, ty, orig: world.solid[ty * world.mapW + tx] });
        }
      }
    }
    doors.push({
      name: o.name,
      x: o.x, y: o.y, w, h,
      cells,
      closedTiles: ownedClosedTiles,
      openTiles: ownedOpenTiles,
      animTiles,
      open: false,
    });
    // a door region without any art is a trap to debug: say so early
    const d = doors[doors.length - 1];
    if (!d.closedTiles.length && !d.openTiles.length && !d.animTiles.length) {
      console.warn(
        'Door "' + o.name + '" has no art: its region contains no "Doors"/"DoorsOpen" tiles and no animated door tile. Paint the door animation inside the door rectangle (and check the Overhead layer is visible in Tiled).'
      );
    }
  }
}

function toggleDoor(door: Door) {
  if (!door.open) {
    for (const t of door.closedTiles) t.obj.hidden = true;
    for (const t of door.openTiles) t.obj.hidden = false;
    for (const c of door.cells) world.solid[c.ty * world.mapW + c.tx] = 0;
    // play the opening half of any animated door tiles (0 -> mid)
    for (const at of door.animTiles) {
      at.seq = at.frames.map((_, i) => i).slice(0, at.mid + 1);
      at.si = 0; at.t = 0;
      at.obj.frame = at.frames[at.seq[0]];
    }
    door.open = true;
  } else {
    // do not slam a door into the agent standing in the doorway
    for (const c of door.cells) {
      const cx = (c.tx + 0.5) * world.tile;
      const cy = (c.ty + 0.5) * world.tile;
      if (Math.abs(player.x - cx) < world.tile && Math.abs(player.y - cy) < world.tile) {
        toast("Step away from the doorway first, Agent.");
        return;
      }
    }
    for (const t of door.closedTiles) t.obj.hidden = false;
    for (const t of door.openTiles) t.obj.hidden = true;
    for (const c of door.cells) world.solid[c.ty * world.mapW + c.tx] = c.orig;
    // play the closing half (mid -> end), then wrap back to frame 0
    for (const at of door.animTiles) {
      at.seq = at.frames.map((_, i) => i).slice(at.mid).concat([0]);
      at.si = 0; at.t = 0;
      at.obj.frame = at.frames[at.seq[0]];
    }
    door.open = false;
  }
}

// step E-triggered animated door tiles (per-frame ms from the map)
function updateDoorAnims(dt: number) {
  for (const door of doors) {
    for (const at of door.animTiles) {
      if (!at.seq) continue;
      at.t += dt * 1000;
      let d = at.durations[at.seq[at.si]] ?? 100;
      while (at.seq && at.t >= d) {
        at.t -= d;
        at.si++;
        if (at.si >= at.seq.length) {
          // sequence done: hold the final frame (open state / closed)
          at.obj.frame = at.frames[at.seq[at.seq.length - 1]];
          at.seq = null;
          break;
        }
        at.obj.frame = at.frames[at.seq[at.si]];
        d = at.durations[at.seq[at.si]] ?? 100;
      }
    }
  }
}

function nearestDoor(): { door: Door; d: number } | null {
  let best: { door: Door; d: number } | null = null;
  let bestD = INTERACT_RANGE;
  for (const door of doors) {
    // distance from the player to the door rectangle
    const dx = Math.max(door.x - player.x, 0, player.x - (door.x + door.w));
    const dy = Math.max(door.y - player.y, 0, player.y - (door.y + door.h));
    const d = Math.max(dx, dy);
    if (d <= bestD) { bestD = d; best = { door, d }; }
  }
  return best;
}

// ---------- animated props ----------
// Animated objects work EXACTLY like the characters: the game loads a
// whole animation spritesheet (a strip of frames) and plays it on
// loop. The placeable props are listed in public/content/props.json:
//   [{ "id": "tv", "sprite": "/assets/limezu/.../animated_old_tv.png", "fps": 6 }]
// Place one in Tiled with a point object named "prop-<id>" (or give it
// x/y in the JSON). A point anchors the sprite's bottom there; a
// rectangle anchors the sprite's bottom-CENTER of the rect, so drawing
// a box over the prop's cells places it exactly. The game measures the
// sheet itself, loads it sliced and plays it - nothing to paint, no
// frame numbers to know. Optional "radius" turns the prop from an
// always-looping animation into a proximity prop (doors): it holds the
// first frame (closed) and only animates to the halfway frame (open)
// while the player stands within radius px, then animates back.
interface PropDef {
  id: string;
  sprite: string;
  fps?: number;   // playback speed, default 6
  fw?: number;    // frame width in px, default 16
  fh?: number;    // frame height in px, default 16
  x?: number;     // fallback position if no Tiled "prop-<id>" object
  y?: number;
  radius?: number; // proximity mode: animate open while player within this many px
}
interface PlayingAnim { obj: any; base: number; frames: number; fps: number; radius?: number; cur: number; timer: number; }
let playingAnims: PlayingAnim[] = [];
let animTimer = 0;
let tileAnimClock = 0; // ms clock for Tiled tile animations (per-frame durations)

function measureSheet(url: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => reject(new Error("missing"));
    img.src = url;
  });
}

async function spawnProps() {
  let defs: PropDef[] = [];
  try {
    const res = await fetch("/content/props.json");
    if (res.ok) defs = await res.json();
  } catch { /* no props file: fine */ }
  for (const def of defs) {
    const spot = world.objects.find((o) => o.name === "prop-" + def.id);
    // A point object anchors the sprite bottom at x/y; a rectangle
    // anchors the bottom-center of the rect (cover the prop's cells).
    const x = spot ? spot.x + (spot.width || 0) / 2 : def.x;
    const y = spot ? spot.y + (spot.height || 0) : def.y;
    if (x === undefined || y === undefined) continue; // prop not placed on the map
    try {
      const fw = def.fw ?? 16;
      const fh = def.fh ?? 16;
      const { w, h } = await measureSheet(def.sprite);
      const sx = Math.max(1, Math.round(w / fw));
      const sy = Math.max(1, Math.round(h / fh));
      await k.loadSprite("prop-" + def.id, def.sprite, { sliceX: sx, sliceY: sy });
      const obj = k.add([
        k.pos(x, y),
        k.anchor("bot"),
        k.sprite("prop-" + def.id, { frame: 0 }),
      ]);
      // single-row strips play frame by frame; taller sheets play
      // linearly (row after row) - fine for LimeZu animated sheets.
      // radius props (doors) start on frame 0 and step toward their
      // target frame only while the player is near (see onUpdate).
      playingAnims.push({ obj, base: 0, frames: sx * sy, fps: def.fps ?? 6, radius: def.radius, cur: 0, timer: 0 });
    } catch {
      console.warn("Animated prop failed to load: " + def.id + " (" + def.sprite + ")");
    }
  }
}

// ---------- camera: fullscreen cover-crop with edge snap ----------
// The camera zoom is an integer (world px -> screen px) so pixels stay
// crisp at any window size, and big enough that the map always covers
// the whole viewport (cover-crop: no black bars anywhere).
let camZoom = 1;

function fitCamera() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let z = Math.max(1, Math.floor(Math.min(vw / 320, vh / 224)));
  if (world) {
    const mapPxW = world.mapW * world.tile;
    const mapPxH = world.mapH * world.tile;
    // zoom up so the full screen is still covered by the map
    z = Math.max(z, Math.ceil(vw / mapPxW), Math.ceil(vh / mapPxH));
  }
  if (z !== camZoom) {
    camZoom = z;
    k.camScale(camZoom);
  }
}

function updateCamera() {
  if (!world) return;
  const viewW = k.width() / camZoom;
  const viewH = k.height() / camZoom;
  const mapPxW = world.mapW * world.tile;
  const mapPxH = world.mapH * world.tile;
  // follow the player, but never show beyond the map (snap to edges);
  // if the view can show the whole map axis, just center it.
  let cx = viewW >= mapPxW ? mapPxW / 2
    : Math.min(Math.max(player.x, viewW / 2), mapPxW - viewW / 2);
  let cy = viewH >= mapPxH ? mapPxH / 2
    : Math.min(Math.max(player.y, viewH / 2), mapPxH - viewH / 2);
  // round to the world-pixel grid so there is no shimmer while walking —
  // unless ?smoothcam=1 (or localStorage serpent_smoothcam=1): sub-pixel
  // camera makes panning perfectly smooth (no pixel-stepping), at the cost
  // of a little pixel shimmer. A/B toggle for the Chromium-on-macOS feel.
  let smoothCam = false;
  try {
    smoothCam =
      localStorage.getItem("serpent_smoothcam") === "1" ||
      new URLSearchParams(location.search).get("smoothcam") === "1";
  } catch {}
  if (!smoothCam) {
    cx = Math.round(cx * camZoom) / camZoom;
    cy = Math.round(cy * camZoom) / camZoom;
  }
  k.camPos(cx, cy);
}

k.onResize(() => fitCamera());

function solidAt(px: number, py: number): boolean {
  if (!world) return true;
  const tx = Math.floor(px / world.tile);
  const ty = Math.floor(py / world.tile);
  if (tx < 0 || ty < 0 || tx >= world.mapW || ty >= world.mapH) return true;
  const v = world.solid[ty * world.mapW + tx];
  if (v === 1) return true; // fully solid (Collision layer)
  return false;
}

// The player's feet are a point, but the sprite is ~16px wide: without
// a small box, walking at a wall/door frame SIDEWAYS lets the body
// visually sink half a tile into the wall art. Test a thin box at
// foot level so the whole sprite stays out of solid cells.
function playerSolidAt(px: number, py: number): boolean {
  return (
    solidAt(px, py) ||
    solidAt(px - PLAYER_HALF_W, py) ||
    solidAt(px + PLAYER_HALF_W, py)
  );
}

// NPCs are solid to the player: a torso-sized box at each character's
// anchor. Wide enough that the player cannot squeeze between a seated
// NPC and their chair, small enough that the talk range (22px) still
// reaches from outside the box. (Dec 4: without this the player could
// walk through the cast and stand INSIDE a seated NPC's chair.)
function npcBlockingAt(px: number, py: number): boolean {
  for (const npc of npcs) {
    if (npc.hidden) continue;
    // Each NPC blocks exactly its visual footprint (Frank Dec 4: an
    // earlier box reached a whole tile above the sprite and walled off
    // walkable floor). Sitters: the full chair, backrest top (py-24)
    // down past the cushion front (py+12). Standers: just the tile the
    // character stands on (py-16..py+4) — the tile north stays free and
    // the sprites still never overlap (a body ends 22px above its feet).
    const sit = !!npc.sit;
    const hw = sit ? 16 : 14;
    const top = npc.py - (sit ? 24 : 16);
    // Sitters also cover the cushion's front edge (cushion art extends
    // ~8px south of the anchor; py+12 keeps the player on the floor tile
    // south of the chair, where their z beats the seated sprite's z).
    if (Math.abs(px - npc.px) < hw && py > top && py < npc.py + (sit ? 12 : 4)) return true;
  }
  return false;
}

async function buildWorld() {
  world = await loadTiled(k, "/assets/maps/hq.json");
  player.x = world.spawn.x;
  player.y = world.spawn.y;
  const c = world.objects.find((o) => o.name === "contract-console");
  if (c) consolePos = { x: c.x, y: c.y + (c.height || 0) };
  fitCamera();

  // Special Agent K: the whole-set generator export, one PNG. (Earlier this ran
  // as one PNG per animation, and before that as a `frames` quad array —
  // the quad path renders blank outside the sheet's top-left 64x64 px,
  // root cause unknown; slices work everywhere, keep using slices.)
  await k.loadSprite(
    "ak",
    "/assets/characters/serpent_agent_k.png",
    { sliceX: 56, sliceY: 20 },
  );

  // The walk-cycle renderer; hidden while standing (idleObj shows then).
  playerObj = k.add([
    k.pos(player.x, player.y),
    k.sprite("ak", { frame: WALK_ROW + ANIM_FRAME.down }),
    k.anchor("bot"),
    k.z(player.y), // depth: sorts against Overhead furniture tiles
  ]);
  // `hidden` is a built-in game-object property in kaplay; setting it
  // as a component value collides ("Duplicate component property"), so
  // assign it right after creation instead.
  playerObj.hidden = true;
  // Standing/idle renderer; visible while not moving.
  idleObj = k.add([
    k.pos(player.x, player.y),
    k.sprite("ak", { frame: IDLE_ROW + ANIM_FRAME.down }),
    k.anchor("bot"),
    k.z(player.y), // depth: sorts against Overhead furniture tiles
  ]);

  // The NPC cast (public/content/npcs.json + Tiled npc-<id> objects)
  await spawnNpcs();
  // Doors + animated props (Tiled "door-<id>" / "prop-<id>" objects)
  initDoors();
  await spawnProps();

  // Hotspot markers for everything the game knows how to interact with
  for (const o of world.objects) {
    if (!interactableDef(o.name)) continue;
    // anchor hotspots at the bottom of the object's cell (x as-authored)
    const hx = o.x;
    const hy = o.y + (o.height || 0);
    hotspots.push({ name: o.name, x: hx, y: hy });
  }

  k.onUpdate(() => {
    if (!overlaysDown()) return;
    const dt = k.dt();
    const dx = (keys["arrowright"] || keys["d"] ? 1 : 0) - (keys["arrowleft"] || keys["a"] ? 1 : 0);
    const dy = (keys["arrowdown"] || keys["s"] ? 1 : 0) - (keys["arrowup"] || keys["w"] ? 1 : 0);
    const nx = player.x + dx * PLAYER_SPEED * dt;
    const ny = player.y + dy * PLAYER_SPEED * dt;
    if (dx && !playerSolidAt(nx, player.y) && !npcBlockingAt(nx, player.y)) player.x = nx;
    if (dy && !playerSolidAt(player.x, ny) && !npcBlockingAt(player.x, ny)) player.y = ny;
    playerObj.pos.x = player.x;
    playerObj.pos.y = player.y;
    playerObj.z = player.y; // feet depth: behind Overhead tiles north of us
    idleObj.pos.x = player.x;
    idleObj.pos.y = player.y;
    idleObj.z = player.y;
    if (dx > 0) facing = "right";
    else if (dx < 0) facing = "left";
    else if (dy > 0) facing = "down";
    else if (dy < 0) facing = "up";
    const moving = dx !== 0 || dy !== 0;
    if (moving) {
      // Six-frame walk cycle per direction, stepped manually.
      idleObj.hidden = true;
      playerObj.hidden = false;
      walkTimer += dt;
      idleTimer = 0;
      playerObj.frame =
        WALK_ROW + ANIM_FRAME[facing] + (Math.floor(walkTimer * WALK_FPS) % 6);
    } else {
      // Standing: gentle idle sway; frame 0 is the plain standing pose.
      playerObj.hidden = true;
      idleObj.hidden = false;
      walkTimer = 0;
      idleTimer += dt;
      idleObj.frame =
        IDLE_ROW + ANIM_FRAME[facing] + (Math.floor(idleTimer * IDLE_FPS) % 6);
    }
    updateNpcs(dt);
    animTimer += dt;
    for (const a of playingAnims) {
      if (a.radius !== undefined) {
        // Proximity prop (door): hold frame 0, step toward the halfway
        // frame while the player is within radius, step back when they leave.
        const near =
          Math.hypot(playerObj.pos.x - a.obj.pos.x, playerObj.pos.y - a.obj.pos.y) <= a.radius;
        const target = near ? Math.floor(a.frames / 2) : 0;
        a.timer += dt;
        const step = 1 / a.fps;
        while (a.timer >= step && a.cur !== target) {
          a.timer -= step;
          a.cur += target > a.cur ? 1 : -1;
        }
        // idle time must not accumulate: otherwise the door skips all
        // intermediate frames the instant the player enters/leaves radius
        if (a.cur === target) a.timer = 0;
        a.obj.frame = a.base + a.cur;
      } else {
        a.obj.frame = a.base + (Math.floor(animTimer * a.fps) % a.frames);
      }
    }
    // Tiled Tile Animation Editor: step tiles that carry animation data
    // (frames + per-frame ms durations come from the map JSON).
    if (world.animatedTiles.length) {
      tileAnimClock += dt * 1000;
      for (const at of world.animatedTiles) {
        let total = 0;
        for (const d of at.durations) total += d;
        let t = tileAnimClock % total;
        for (let i = 0; i < at.frames.length; i++) {
          if (t < at.durations[i]) {
            at.obj.frame = at.frames[i];
            break;
          }
          t -= at.durations[i];
        }
      }
    }
    updateDoorAnims(dt);
    // auto-close: once the player has walked away from an open door,
    // slide it shut behind them (E to close still works when nearby).
    for (const door of doors) {
      if (!door.open) continue;
      const dx = Math.max(door.x - player.x, 0, player.x - (door.x + door.w));
      const dy = Math.max(door.y - player.y, 0, player.y - (door.y + door.h));
      if (dx * dx + dy * dy > AUTO_CLOSE_DIST * AUTO_CLOSE_DIST) toggleDoor(door);
    }
    updateCamera();
    if (toastActive) {
      if (performance.now() > toastUntil) {
        toastActive = false;
        promptEl.classList.add("hidden");
        promptEl.classList.remove("notice");
      }
      return;
    }
    const near = nearestInteractable();
    const nearNpc = nearestNpc();
    const nearDoorRes = nearestDoor();
    // prefer whichever is actually closest (talk / use / door)
    const dSpot = near
      ? Math.max(Math.abs(player.x - near.spot.x), Math.abs(player.y - near.spot.y))
      : Infinity;
    const dNpc = nearNpc
      ? Math.max(Math.abs(player.x - nearNpc.px), Math.abs(player.y - nearNpc.py))
      : Infinity;
    const dDoor = nearDoorRes ? nearDoorRes.d : Infinity;
    if (nearNpc && dNpc <= dSpot && dNpc <= dDoor) {
      setPrompt("[E] Talk to " + nearNpc.name);
    } else if (nearDoorRes && dDoor <= dSpot) {
      setPrompt(nearDoorRes.door.open ? "[E] Close door" : "[E] Open door");
    } else if (near) {
      setPrompt("[E] " + near.def.label);
    } else {
      promptEl.classList.add("hidden");
    }
  });
}

// ---------- state ----------
const keys: Record<string, boolean> = {};
window.addEventListener("keydown", (e) => {
  const k2 = e.key.toLowerCase();
  if (["arrowup","arrowdown","arrowleft","arrowright"," "].includes(k2)) e.preventDefault();
  if (e.target instanceof HTMLInputElement) return; // typing in a field
  keys[k2] = true;
  if (k2 === "escape" && dialogueOpen) { closeDialogue(); return; }
  if (dialogueOpen) {
    // number keys pick a conversation topic while the list is up
    if (dialogueMode === "choices" && /^[1-9]$/.test(e.key)) {
      pickChoice(parseInt(e.key, 10) - 1);
      return;
    }
    if (k2 === "e" && !e.repeat) advanceDialogue();
    return;
  }
  if (k2 === "e" && !e.repeat && overlaysDown()) {
    const nearNpc = nearestNpc();
    const near = nearestInteractable();
    const nearDoorRes = nearestDoor();
    const dSpot = near
      ? Math.max(Math.abs(player.x - near.spot.x), Math.abs(player.y - near.spot.y))
      : Infinity;
    const dNpc = nearNpc
      ? Math.max(Math.abs(player.x - nearNpc.px), Math.abs(player.y - nearNpc.py))
      : Infinity;
    const dDoor = nearDoorRes ? nearDoorRes.d : Infinity;
    if (nearNpc && dNpc <= dSpot && dNpc <= dDoor) openDialogue(nearNpc);
    else if (nearDoorRes && dDoor <= dSpot) toggleDoor(nearDoorRes.door);
    else if (near) near.def.action();
  }
});
window.addEventListener("keyup", (e) => {
  if (e.target instanceof HTMLInputElement) return;
  keys[e.key.toLowerCase()] = false;
});

function overlaysDown(): boolean {
  return modal.classList.contains("hidden") && authOverlay.classList.contains("hidden")
    && !computerOpen && !whiteboardOpen && !arcadeOpen && !personnelOpen && !dialogueOpen && !welcomeOpen;
}

// ---------- first-visit welcome ----------
// Orientation popup: shows every time an agent lands in HQ (after the
// world is ready and any login is done). Frank (Dec 2): always show —
// it doubles as the "game has loaded" signal on the entry page.
let worldReady = false;
let welcomeOpen = false;
let welcomeSeen = false;

function maybeShowWelcome() {
  if (welcomeSeen || welcomeOpen || !worldReady) return;
  // if the auth screen is up, wait until the agent has actually signed in
  if (supabase && !authOverlay.classList.contains("hidden")) return;
  // first login: the callsign prompt comes before the orientation
  if (callsignOpen) return;
  welcomeOpen = true;
  for (const kk of Object.keys(keys)) keys[kk] = false;
  welcomeEl.classList.remove("hidden");
}

welcomeOk.addEventListener("click", () => {
  welcomeSeen = true;
  welcomeOpen = false;
  welcomeEl.classList.add("hidden");
  window.serpentTrack?.("welcome_dismissed");
});
window.addEventListener("keydown", (e) => {
  if (welcomeOpen && (e.key === "Enter" || e.key === "Escape")) {
    e.preventDefault();
    welcomeOk.click();
  }
});

let contracts: Contract[] = [];
const devAnswers: Record<string, string> = {};
const solved = new Set<string>();
let score = 0;
let attempts = 0;
let activeContract: Contract | null = null;

// ---------- supabase / auth ----------
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const CHECK_ENDPOINT = import.meta.env.VITE_CHECK_ANSWER_URL as string | undefined;

const supabase = SUPABASE_URL && SUPABASE_ANON_KEY
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

let userId: string | null = null;

async function initAuth() {
  if (!supabase) return; // DEV MODE: no auth
  const { data: { session } } = await supabase.auth.getSession();
  if (session) await onSignedIn();
  else authOverlay.classList.remove("hidden");
  supabase.auth.onAuthStateChange(async (_event, s) => {
    if (s) { authOverlay.classList.add("hidden"); await onSignedIn(); }
    else { authOverlay.classList.remove("hidden"); userId = null; solved.clear(); score = 0; agentEl.textContent = "Special Agent K"; scoreEl.textContent = "0 pts"; }
  });
}

authBtn.addEventListener("click", async () => {
  if (!supabase) return;
  const email = authEmail.value.trim();
  if (!email) { setAuthStatus("Enter an email address.", "bad"); return; }
  authBtn.textContent = "SENDING…";
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: location.origin },
  });
  authBtn.textContent = "SEND MAGIC LINK";
  if (error) { setAuthStatus("Sign-in failed: " + error.message, "bad"); return; }
  setAuthStatus("Magic link sent to " + email + ". Open it in this browser to continue.", "ok");
});

authEmail.addEventListener("keydown", (e) => {
  if (e.key === "Enter") authBtn.click();
  e.stopPropagation();
});

function setAuthStatus(msg: string, cls: string) {
  authStatus.textContent = msg;
  authStatus.className = cls;
}

async function onSignedIn() {
  if (!supabase) return;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    // Stale local session (e.g. the account was deleted server-side):
    // clear it and put the sign-in screen back up instead of stranding
    // the agent signed-out with no way back to login.
    await supabase.auth.signOut();
    authOverlay.classList.remove("hidden");
    return;
  }
  userId = user.id;
  window.serpentTrack?.("signed_in");
  // Profile (created by trigger) → codename
  const { data: profile } = await supabase
    .from("profiles").select("codename").eq("id", userId).single();
  agentEl.textContent = profile?.codename ?? "Agent";
  codenameInput.value = profile?.codename ?? "";
  // No callsign chosen yet -> first login: ask for one before the
  // orientation. The DB trigger pre-fills an auto-generated "agent-…"
  // name, so that placeholder counts as "not chosen" too.
  if (!profile?.codename || profile.codename.startsWith("agent-")) {
    callsignOpen = true;
    callsignOverlay.classList.remove("hidden");
    setTimeout(() => callsignInput.focus(), 50);
  }
  // Own correct submissions → solved set + score
  const { data: rows } = await supabase
    .from("submissions").select("contract_slug").eq("profile_id", userId).eq("correct", true);
  solved.clear();
  score = 0;
  for (const r of rows ?? []) {
    solved.add(r.contract_slug);
    const c = contracts.find((x) => x.slug === r.contract_slug);
    score += c?.points ?? 0;
  }
  scoreEl.textContent = score + " pts";
  renderList();
  maybeShowWelcome(); // signed in: show orientation if this is the first visit
}

codenameSave.addEventListener("click", async () => {
  if (!supabase || !userId) return;
  const name = codenameInput.value.trim();
  if (!name) { codenameFeedback.textContent = "Pick a codename, Agent."; codenameFeedback.className = "bad"; return; }
  const { error } = await supabase.from("profiles").update({ codename: name }).eq("id", userId);
  if (error) {
    codenameFeedback.textContent = error.message.includes("duplicate")
      ? "Codename taken. You are not the only agent with taste."
      : "Rename failed: " + error.message;
    codenameFeedback.className = "bad";
    return;
  }
  agentEl.textContent = name;
  codenameFeedback.textContent = "Codename updated. ✔";
  codenameFeedback.className = "ok";
});

callsignSave.addEventListener("click", async () => {
  if (!supabase || !userId) return;
  const name = callsignInput.value.trim();
  if (!name) { callsignFeedback.textContent = "Enter a callsign, Agent."; callsignFeedback.className = "bad"; return; }
  const { error } = await supabase.from("profiles").update({ codename: name }).eq("id", userId);
  if (error) {
    callsignFeedback.textContent = error.message.includes("duplicate")
      ? "Callsign taken. You are not the only agent with taste."
      : "Registration failed: " + error.message;
    callsignFeedback.className = "bad";
    return;
  }
  agentEl.textContent = name;
  codenameInput.value = name;
  callsignOpen = false;
  callsignOverlay.classList.add("hidden");
  window.serpentTrack?.("callsign_set");
  maybeShowWelcome();
});

callsignInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") callsignSave.click();
  e.stopPropagation();
});

logoutBtn.addEventListener("click", async () => {
  if (!supabase) return;
  await supabase.auth.signOut();
  modal.classList.add("hidden");
});

// ---------- console UI ----------
function openConsole() {
  modal.classList.remove("hidden");
  window.serpentTrack?.("console_opened");
  showTab("contracts");
}
(document.getElementById("console-close") as HTMLElement).onclick = () => modal.classList.add("hidden");

for (const t of tabs) {
  t.addEventListener("click", () => showTab(t.dataset.tab!));
}

function showTab(name: string) {
  for (const t of tabs) t.classList.toggle("active", t.dataset.tab === name);
  listEl.classList.toggle("hidden", name !== "contracts");
  detailEl.classList.add("hidden");
  leaderboardEl.classList.toggle("hidden", name !== "leaderboard");
  agentIdEl.classList.toggle("hidden", name !== "agent");
  if (name === "contracts") renderList();
  if (name === "leaderboard") loadLeaderboard();
  if (name === "agent") codenameFeedback.textContent = "";
}

function renderList() {
  listEl.innerHTML = "";
  for (const c of contracts) {
    const li = document.createElement("li");
    if (solved.has(c.slug)) li.classList.add("done");
    li.innerHTML = `<span class="cl-title">${c.emoji} ${c.title}</span>` +
      `<span class="cl-pts">${solved.has(c.slug) ? "✔ " : ""}${c.points} pts · ${c.difficulty}</span>`;
    li.onclick = () => showDetail(c);
    listEl.appendChild(li);
  }
}

function showDetail(c: Contract) {
  activeContract = c;
  attempts = 0;
  renderList();
  listEl.classList.add("hidden");
  detailEl.classList.remove("hidden");
  (document.getElementById("cd-title") as HTMLElement).textContent = `${c.emoji} ${c.title}`;
  (document.getElementById("cd-meta") as HTMLElement).textContent =
    `${c.discipline} · ${c.difficulty} · ${c.points} pts`;
  (document.getElementById("cd-brief") as HTMLElement).textContent = c.brief;
  (document.getElementById("cd-hint") as HTMLElement).classList.add("hidden");
  (document.getElementById("cd-answer") as HTMLInputElement).value = "";
  const fb = document.getElementById("cd-feedback") as HTMLElement;
  fb.textContent = solved.has(c.slug) ? "Already solved. ✔" : "";
  setTimeout(() => (document.getElementById("cd-answer") as HTMLInputElement).focus(), 30);
}

(document.getElementById("cd-back") as HTMLElement).onclick = () => showTab("contracts");

async function loadLeaderboard() {
  leaderboardList.innerHTML = "<li><em>Loading…</em></li>";
  let rows: { codename: string; points: number }[] | null = null;
  if (supabase) {
    const { data } = await supabase
      .from("leaderboard")
      .select("codename, points")
      .order("points", { ascending: false })
      .limit(10);
    rows = data;
  }
  if (!rows || rows.length === 0) {
    leaderboardList.innerHTML = "<li><em>No scores yet. Be the first agent on the board.</em></li>";
    return;
  }
  leaderboardList.innerHTML = "";
  rows.forEach((r, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<span class="lb-rank">${i + 1}.</span><span class="lb-name">${esc(r.codename)}</span><span class="lb-pts">${r.points} pts</span>`;
    leaderboardList.appendChild(li);
  });
}

function esc(s: string): string {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

// ---------- answer checking ----------
async function checkAnswer(c: Contract, answer: string): Promise<{ correct: boolean; error?: string }> {
  if (CHECK_ENDPOINT && supabase) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return { correct: false, error: "Sign in first, Agent." };
    const res = await fetch(CHECK_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + session.access_token,
      },
      body: JSON.stringify({ slug: c.slug, answer }),
    });
    if (res.status === 401) return { correct: false, error: "Sign-in expired. Refresh and try again." };
    if (res.status === 429) return { correct: false, error: "Too many attempts. Take a breath, Agent." };
    if (!res.ok) {
      // Surface the server's real message so failures are diagnosable.
      let msg = "The console is unreachable (HTTP " + res.status + ").";
      try {
        const body = await res.json();
        if (body && body.error) msg = body.error + " (HTTP " + res.status + ")";
      } catch { /* not JSON: keep default */ }
      return { correct: false, error: msg };
    }
    return res.json();
  }
  // DEV MODE: local compare against gitignored answers.dev.json
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const ans = devAnswers[c.slug];
  return { correct: !!ans && norm(ans) === norm(answer) };
}

(document.getElementById("cd-submit") as HTMLElement).onclick = async () => {
  const c = activeContract;
  if (!c) return;
  const input = document.getElementById("cd-answer") as HTMLInputElement;
  const fb = document.getElementById("cd-feedback") as HTMLElement;
  fb.textContent = "Checking…";
  fb.className = "";
  try {
    const res = await checkAnswer(c, input.value);
    if (res.error) { fb.textContent = res.error; fb.className = "bad"; return; }
    if (res.correct) {
      if (!solved.has(c.slug)) {
        solved.add(c.slug);
        score += c.points;
        scoreEl.textContent = score + " pts";
      }
      fb.textContent = "Correct! +" + c.points + " points.";
      fb.className = "ok";
      setTimeout(() => showTab("contracts"), 1200);
    } else {
      attempts++;
      fb.textContent = "Incorrect, Agent. Look again.";
      fb.className = "bad";
      if (attempts >= 3) {
        const hint = document.getElementById("cd-hint") as HTMLElement;
        hint.textContent = "Hint: " + c.hint;
        hint.classList.remove("hidden");
      }
    }
  } catch {
    fb.textContent = "Connection error. Try again.";
    fb.className = "bad";
  }
};

(document.getElementById("cd-answer") as HTMLInputElement).addEventListener("keydown", (e) => {
  if (e.key === "Enter") (document.getElementById("cd-submit") as HTMLElement).click();
  e.stopPropagation();
});

// ---------- content ----------
async function loadContracts() {
  const res = await fetch("/content/contracts/index.json");
  contracts = await res.json();
}

async function loadDevAnswers() {
  try {
    const r = await fetch("/content/contracts/answers.dev.json");
    if (r.ok) Object.assign(devAnswers, await r.json());
  } catch { /* absent in prod: answers come from the server */ }
}

// ---------- boot ----------
scoreEl.textContent = "0 pts";
agentEl.textContent = "Special Agent K";
// Loading watchdog (Dec 4): a GPU/driver wedge can freeze the load
// forever with NO error and NO message (prompted by a player's
// full-system crash during a load). After 25s, replace the silent
// splash with something actionable instead of leaving agents staring
// at "Starting SERPENT OS 95...".
window.setTimeout(() => {
  if (worldReady) return;
  promptEl.textContent =
    "HQ is taking unusually long to load. Hard-refresh (Cmd/Ctrl+Shift+R), " +
    "try ?gllegacy=1, or another browser. If it still fails, open the " +
    "browser console (F12) and report the red error text.";
  promptEl.classList.remove("hidden");
}, 25000);
buildWorld()
  .then(() => {
    // world rendered: drop the loading screen, maybe greet the agent
    worldReady = true;
    loadingEl.classList.add("hidden");
    window.serpentTrack?.("game_loaded");
    maybeShowWelcome();
  })
  .then(() => loadContracts())
  .then(loadDevAnswers)
  .then(initAuth)
  .catch((err) => {
    console.error(err);
    promptEl.textContent = "World failed to load: " + err.message;
    promptEl.classList.remove("hidden");
  });

// ---------- SERPENT OS computer bridge (src/computer.js) ----------
// The desk computer UI talks to the game exclusively through this API.
(window as any).SERPENT_GAME = {
  isAuthed: () => !supabase || !!userId,
  getContracts: () => contracts,
  isSolved: (slug: string) => solved.has(slug),
  submitAnswer: async (c: Contract, answer: string) => {
    let res: { correct: boolean; error?: string };
    try {
      res = await checkAnswer(c, answer);
    } catch {
      return { correct: false, error: "Connection error. Try again." };
    }
    if (res.correct && !solved.has(c.slug)) {
      solved.add(c.slug);
      score += c.points;
      scoreEl.textContent = score + " pts";
    }
    return res;
  },
  getLeaderboard: async (range = "all") => {
    if (!supabase) return [];
    const view = range === "month" ? "leaderboard_month" : "leaderboard";
    const { data } = await supabase
      .from(view)
      .select("codename, points, contracts_solved")
      .order("points", { ascending: false })
      .limit(50);
    return data ?? [];
  },
  getCodename: () => codenameInput.value || agentEl.textContent || "Special Agent K",
  saveCodename: async (name: string) => {
    if (!supabase || !userId) return { ok: false, error: "Sign in first, Agent." };
    const { error } = await supabase.from("profiles").update({ codename: name }).eq("id", userId);
    if (error) {
      return {
        ok: false,
        error: error.message.includes("duplicate")
          ? "Codename taken. You are not the only agent with taste."
          : "Rename failed: " + error.message,
      };
    }
    agentEl.textContent = name;
    codenameInput.value = name;
    return { ok: true };
  },
  // Arcade (src/arcade.js): persistent but NOT anti-cheat protected by design.
  submitArcadeScore: async (game: string, arcScore: number) => {
    if (!supabase || !userId) return { ok: false, error: "Sign in first, Agent." };
    const { error } = await supabase
      .from("arcade_scores")
      .insert({ profile_id: userId, game, score: arcScore });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  },
  getArcadeScores: async (game: string) => {
    if (!supabase) return [];
    const { data } = await supabase
      .from("arcade_top")
      .select("codename, score")
      .eq("game", game)
      .order("score", { ascending: false })
      .limit(10);
    return data ?? [];
  },
  logout: () => logoutBtn.click(),
};

