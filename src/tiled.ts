// ============================================================
// SERPENT HQ — minimal Tiled (JSON) map loader
// Maps are authored in Tiled and exported as .json.
// Conventions (v2, deliberately SIMPLE):
//   - SOLIDITY: the "Collision" layer is the ONLY source of solid
//     cells. Paint it yourself; no layer has automatic collision.
//     Door rectangles toggle the cells under them (open = walkable).
//   - DEPTH: one uniform rule. "Ground" and "Props Lower" are floor
//     level: they are baked into a single static image that always
//     draws under everything (a player can never clip behind a rug).
//     Every OTHER tile layer gets z = the tile's bottom edge, so a
//     character standing north of a tile is behind it, south of it
//     in front of it. Characters' z is their feet position.
//   - an object layer named "Objects" holds named point objects:
//     "player-spawn", "contract-console", "door-<id>" rectangles,
//     "npc-<id>" points, "prop-<id>" points.
//   - DOORS: closed art tiles on "Doors" (or, better, one animated
//     door tile inside the door rectangle on any visible layer);
//     optional open art on "DoorsOpen" (same cells, hidden until
//     opened); a rectangle object named "door-<id>" marks the door
//     region. The game toggles visibility + collision cells.
//   - ANIMATED PROPS: point objects named "prop-<id>" play the
//     spritesheet listed for that id in public/content/props.json.
// ============================================================

export interface Vec {
  x: number;
  y: number;
}

export interface Interactable {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DoorTile {
  x: number;   // world px (tile center)
  y: number;
  tx: number;  // tile coords
  ty: number;
  w: number;   // sprite size in px (oversized tiles spill beyond their cell)
  h: number;
  name: string; // kaplay sprite name (= Tiled tileset name)
  frame: number; // frame inside that tileset (gid - firstgid)
  obj: any;     // live game object (hide/destroy to swap art)
}

export interface TiledWorld {
  tile: number;              // tile size in px (16)
  mapW: number;              // map width in tiles
  mapH: number;              // map height in tiles
  solid: Uint8Array;         // 1 = solid, length mapW*mapH, row-major (mutable: doors toggle it)
  spawn: Vec;                // px
  objects: Interactable[];  // named objects from "Objects" layer (px)
  tilesByLayer: Record<string, DoorTile[]>; // "Doors" / "DoorsOpen" tile handles
  animatedTiles: AnimatedTileInfo[]; // Tiled tile animations to step every frame
}

export interface AnimatedTileInfo {
  obj: any;        // live game object whose .frame we step
  frames: number[];   // tile ids (sprite frames) in order
  durations: number[]; // ms per frame (Tiled animation editor)
  tx: number;      // cell the tile was painted in (for door regions)
  ty: number;
  w: number;       // sprite size in px (for door art footprints)
  h: number;
}

interface TiledTileset {
  firstgid: number;
  name: string;
  image: string;
  columns: number;
  tilecount: number;
  tilewidth: number;
  tileheight: number;
  // Tiled stores per-tile meta here, incl. the Tile Animation Editor data
  tiles?: { id: number; animation?: { tileid: number; duration: number }[] }[];
}

interface TiledLayer {
  name: string;
  type: "tilelayer" | "objectgroup" | string;
  visible: boolean;
  width?: number;
  height?: number;
  data?: number[];
  objects?: { name: string; type: string; x: number; y: number; width: number; height: number }[];
}

// A drawable source for one tileset frame: either a plain image or one
// chunk canvas of an oversized sheet. Used to BAKE the floor layers
// (Ground + Props Lower) into one static picture instead of one game
// object per tile (1,100+ objects saved every frame).
interface DrawableSource { src: CanvasImageSource; sx: number; sy: number; sw: number; sh: number; }

// k is the KAPLAY context (typed loosely on purpose: this module
// should not depend on kaplay's full type surface).
export async function loadTiled(k: any, mapUrl: string): Promise<TiledWorld> {
  const res = await fetch(mapUrl);
  if (!res.ok) throw new Error("Map not found: " + mapUrl + " (HTTP " + res.status + ")");
  const map = await res.json();

  const tile: number = map.tilewidth;
  if (tile !== map.tileheight) throw new Error("Non-square tiles not supported");

  const mapW: number = map.width;
  const mapH: number = map.height;
  const layers: TiledLayer[] = map.layers ?? [];
  const tilesets: TiledTileset[] = map.tilesets ?? [];

  // Resolve tileset image paths against the map URL (handles "../").
  const mapPath = new URL(mapUrl, location.origin);
  const loaded: { ts: TiledTileset; name: string; chunkRows: number; chunked: boolean; drawable: (frame: number) => DrawableSource | null }[] = [];
  // Which tilesets does the map actually PAINT? A Tiled project often
  // still references tilesets whose art has since been moved or deleted
  // (Dec 4: the old klumgongyn strip outlived its PNG). A tileset with
  // zero painted tiles is harmless: probe its image and SKIP it with a
  // warning when the image fails, instead of killing the whole world
  // load. A tileset the map does paint keeps failing loudly, as it
  // should (missing real art must be visible, not silently blank).
  const usedGids = new Set<number>();
  for (const l of map.layers ?? []) {
    if (l.type !== "tilelayer" || !Array.isArray(l.data)) continue;
    for (const gid of l.data) {
      const g = gid & 0x1fffffff; // strip Tiled's flip-flag bits
      if (g) usedGids.add(g);
    }
  }
  const tsIsUsed = (ts: TiledTileset): boolean => {
    const lo = ts.firstgid, hi = ts.firstgid + (ts.tilecount ?? 0) - 1;
    for (const g of usedGids) if (g >= lo && g <= hi) return true;
    return false;
  };
  // GPU textures have a maximum size (4096 on weak/mobile GPUs, up to
  // 16384 on desktops). Tileset images taller than that (e.g.
  // Interiors_16x16 is 256x17024) render as SOLID BLACK in the browser,
  // while Tiled itself shows them fine (it draws in chunks). So: split
  // any oversized sheet into vertical chunks of <=MAX_TEX px and load
  // each chunk as its own sprite "<name>~<chunk>".
  const MAX_TEX = 4096;
  for (const ts of tilesets) {
    // "data:" images (small placeholder tilesets) pass through as-is;
    // everything else resolves relative to the map URL (handles "../").
    const imgPath = ts.image.startsWith("data:")
      ? ts.image
      : new URL(ts.image, mapPath).pathname;
    // Unused tileset with a broken/missing image: warn and skip
    if (!ts.image.startsWith("data:") && !tsIsUsed(ts)) {
      const probe = new Image();
      probe.src = imgPath;
      let probeOk = true;
      await new Promise<void>((r) => {
        probe.onload = () => r();
        probe.onerror = () => { probeOk = false; r(); };
      });
      if (!probeOk) {
        console.warn("Skipping unused tileset (image failed to load): " + ts.name + " -> " + imgPath);
        continue;
      }
    }
    const sliceX = ts.columns;
    const sliceY = Math.ceil(ts.tilecount / ts.columns);
    const sheetH = ts.tileheight * sliceY;
    // frame -> pixel rect inside a drawable image (plain sheet or chunk)
    const rectIn = (imgW: number, frame: number) => {
      const cols = ts.columns;
      const fx = (frame % cols) * ts.tilewidth;
      const fy = Math.floor(frame / cols) * ts.tileheight;
      void imgW;
      return { fx, fy };
    };
    if (ts.image.startsWith("data:") || sheetH <= MAX_TEX) {
      await k.loadSprite(ts.name, imgPath, { sliceX, sliceY });
      // keep a drawable copy for floor baking (browser caches the file)
      let src: CanvasImageSource | null = null;
      if (!ts.image.startsWith("data:")) {
        const im = new Image();
        im.src = imgPath;
        await new Promise<void>((ok) => { im.onload = () => ok(); im.onerror = () => ok(); });
        if (im.naturalWidth) src = im;
      } else {
        const im = new Image();
        im.src = ts.image;
        await new Promise<void>((ok) => { im.onload = () => ok(); im.onerror = () => ok(); });
        if (im.naturalWidth) src = im;
      }
      const s = src;
      loaded.push({
        ts, name: ts.name, chunkRows: sliceY, chunked: false,
        drawable: s
          ? (frame: number) => {
              const { fx, fy } = rectIn(0, frame);
              return { src: s, sx: fx, sy: fy, sw: ts.tilewidth, sh: ts.tileheight };
            }
          : () => null,
      });
      continue;
    }
    // oversized sheet: fetch pixels, slice into chunk sprites (keep the
    // chunk canvases around for the floor bake)
    const img = new Image();
    img.src = imgPath;
    await new Promise<void>((ok, err) => {
      img.onload = () => ok();
      img.onerror = () => err(new Error("Tileset image failed: " + imgPath));
    });
    const chunkRows = Math.floor(MAX_TEX / ts.tileheight); // tile rows per chunk
    const chunkPx = chunkRows * ts.tileheight;
    const chunkCount = Math.ceil(img.height / chunkPx);
    const chunks: HTMLCanvasElement[] = [];
    for (let c = 0; c < chunkCount; c++) {
      const cy = c * chunkPx;
      const chPx = Math.min(chunkPx, img.height - cy);
      const cv = document.createElement("canvas");
      cv.width = img.width;
      cv.height = chPx;
      cv.getContext("2d")!.drawImage(img, 0, cy, img.width, chPx, 0, 0, img.width, chPx);
      chunks.push(cv);
      await k.loadSprite(ts.name + "~" + c, cv.toDataURL("image/png"), {
        sliceX,
        sliceY: Math.ceil(chPx / ts.tileheight),
      });
    }
    loaded.push({
      ts, name: ts.name, chunkRows, chunked: true,
      drawable: (frame: number) => {
        const perChunk = ts.columns * chunkRows;
        const chunk = Math.floor(frame / perChunk);
        const inChunk = frame - chunk * perChunk;
        const { fx, fy } = rectIn(0, inChunk);
        const cv = chunks[chunk];
        if (!cv) return null;
        return { src: cv, sx: fx, sy: fy, sw: ts.tilewidth, sh: ts.tileheight };
      },
    });
  }

  const gidToSprite = (gid: number): { name: string; frame: number; ts: TiledTileset } | null => {
    if (gid <= 0) return null;
    for (let i = loaded.length - 1; i >= 0; i--) {
      const e = loaded[i];
      if (gid >= e.ts.firstgid) {
        const frame = gid - e.ts.firstgid;
        if (!e.chunked) return { name: e.name, frame, ts: e.ts };
        const perChunk = e.ts.columns * e.chunkRows;
        const chunk = Math.floor(frame / perChunk);
        return { name: e.name + "~" + chunk, frame: frame - chunk * perChunk, ts: e.ts };
      }
    }
    return null;
  };
  // drawable rect for a gid, used by the floor bake
  const gidToDrawable = (gid: number): DrawableSource | null => {
    if (gid <= 0) return null;
    for (let i = loaded.length - 1; i >= 0; i--) {
      const e = loaded[i];
      if (gid >= e.ts.firstgid) return e.drawable(gid - e.ts.firstgid);
    }
    return null;
  };

  const solid = new Uint8Array(mapW * mapH);
  const objects: Interactable[] = [];
  const tilesByLayer: Record<string, DoorTile[]> = {};
  const animatedTiles: AnimatedTileInfo[] = [];

  // Floor-level layers get BAKED: every Ground + Props Lower tile is
  // drawn onto one offscreen canvas that is added as a single sprite
  // underneath everything (one draw call instead of 1,100+).
  const isFloorLayer = (name: string) => name === "Ground" || name === "Props Lower";
  const bake = document.createElement("canvas");
  bake.width = mapW * tile;
  bake.height = mapH * tile;
  const bctx = bake.getContext("2d")!;
  bctx.imageSmoothingEnabled = false;
  let bakedAny = false;

  // ROW STRIPS: every STATIC tile-sized tile of the non-floor layers
  // bakes into one thin strip canvas per map row (~28 strips instead
  // of ~900 live sprites). The depth rule survives intact: each strip
  // sits at z = its row's bottom edge (minus a hair), exactly where
  // its tiles used to sit, so the player still sorts between rows and
  // live objects at the same row (door art, animated tiles) draw on
  // top. kaplay does NOT batch draw calls: ~900 sprites = ~900 GL
  // draws per frame, which pegs Chromium-on-macOS's GPU thread and
  // throttles the game to ~15fps on MacBooks (verified via trace Dec
  // 2: 16.2s GPU work in a 16s recording, JS nearly idle).
  const strips: HTMLCanvasElement[] = [];
  const stripCtxs: CanvasRenderingContext2D[] = [];
  const stripAny: boolean[] = [];
  for (let y = 0; y < mapH; y++) {
    const cv = document.createElement("canvas");
    cv.width = mapW * tile;
    cv.height = tile;
    const cx = cv.getContext("2d")!;
    cx.imageSmoothingEnabled = false;
    strips.push(cv);
    stripCtxs.push(cx);
    stripAny.push(false);
  }

  for (const layer of layers) {
    if (layer.type === "tilelayer" && layer.data) {
      // A short/long array renders garbage and breaks collision silently:
      // fail loudly instead.
      if (layer.data.length !== mapW * mapH) {
        throw new Error(
          `Map layer "${layer.name}" has ${layer.data.length} tiles, expected ${mapW * mapH} (${mapW}x${mapH})`
        );
      }
      // SOLIDITY: the "Collision" layer is the only source of solid
      // cells. It is never rendered. No automatic collision anywhere.
      //   value 1 (painted on "Collision") = the full cell blocks
      // "Collision Low" is a RETIRED experiment: ignored entirely
      // (never solid, never rendered). Leftover paint there is
      // harmless; the layer can be deleted from the map.
      if (layer.name === "Collision") {
        for (let i = 0; i < layer.data.length && i < solid.length; i++) {
          if (layer.data[i] > 0) solid[i] = 1;
        }
        continue;
      }
      if (layer.name === "Collision Low") continue; // retired: fully ignored
      // "Overhead" (door art, by convention) renders even when the
      // layer is unchecked in Tiled: hiding it there is a painting aid,
      // not an export intent. It kept shipping invisible by accident.
      const renderAnyway =
        layer.name === "Overhead" || layer.name === "Doors" || layer.name === "DoorsOpen";
      if (!layer.visible && !renderAnyway) continue;
      for (let y = 0; y < mapH; y++) {
        for (let x = 0; x < mapW; x++) {
          // Tiled packs flip/rotate flags into the top 3 bits of
          // every gid (0x80000000=H, 0x40000000=V, 0x20000000=diag).
          const raw = layer.data[y * mapW + x] ?? 0;
          const fh = (raw & 0x80000000) !== 0;
          const fv = (raw & 0x40000000) !== 0;
          const fd = (raw & 0x20000000) !== 0;
          const gid = raw & 0x1fffffff;
          const s = gidToSprite(gid);
          if (!s) continue;
          // Tiled renders tiles BIGGER than the map's tile size anchored
          // to the cell's BOTTOM-LEFT (they extend up/right; see the TMX
          // format docs). Match that here so oversized tiles (32x32 door
          // frames on this 16px map) land exactly where Tiled shows them.
          const big = s.ts.tilewidth > tile || s.ts.tileheight > tile;
          const px = big ? x * tile + s.ts.tilewidth / 2 : x * tile + tile / 2;
          const py = big ? (y + 1) * tile - s.ts.tileheight / 2 : y * tile + tile / 2;
          const isDoors = layer.name === "Doors";
          const isDoorsOpen = layer.name === "DoorsOpen";
          const flags = (fh ? 1 : 0) | (fv ? 2 : 0) | (fd ? 4 : 0);

          // FLOOR LEVEL: Ground + Props Lower bake into the static
          // background. A player can never walk "behind" a floor tile;
          // characters and every other layer always draw over it.
          if (isFloorLayer(layer.name)) {
            const d = gidToDrawable(gid);
            if (d) {
              bctx.save();
              // bottom-left anchor for oversized tiles, like Tiled
              const dx = big ? x * tile : x * tile;
              const dy = (y + 1) * tile - (big ? s.ts.tileheight : tile);
              bctx.translate(dx, dy);
              if (flags === 1) { bctx.scale(-1, 1); bctx.translate(-(big ? s.ts.tilewidth : tile), 0); }
              else if (flags === 2) { bctx.scale(1, -1); bctx.translate(0, -(big ? s.ts.tileheight : tile)); }
              else if (flags === 3) { bctx.scale(-1, -1); bctx.translate(-(big ? s.ts.tilewidth : tile), -(big ? s.ts.tileheight : tile)); }
              // Tiled renders the diagonal flag FIRST (an x/y axis swap),
              // then the horizontal and vertical flips (TMX spec). Cases
              // 5/6/7 used to be a bare rotate, which drew the tile one
              // cell left/up and left its own cell EMPTY (the black tile
              // at the tram's corner, Dec 4). These keep the art in-cell:
              //   4 (D)    = transpose
              //   5 (D|H)  = transpose then H = rotate 90 CW
              //   6 (D|V)  = transpose then V = rotate 90 CCW
              //   7 (D|H|V)= anti-diagonal mirror
              else if (flags === 4) { bctx.rotate(Math.PI / 2); bctx.scale(1, -1); }
              else if (flags === 5) { bctx.translate(big ? s.ts.tilewidth : tile, 0); bctx.rotate(Math.PI / 2); }
              else if (flags === 6) { bctx.translate(0, big ? s.ts.tileheight : tile); bctx.rotate(-Math.PI / 2); }
              else if (flags === 7) { bctx.translate(big ? s.ts.tilewidth : tile, big ? s.ts.tileheight : tile); bctx.scale(1, -1); bctx.rotate(Math.PI / 2); }
              bctx.drawImage(d.src, d.sx, d.sy, d.sw, d.sh, 0, 0, d.sw, d.sh);
              bctx.restore();
              bakedAny = true;
            }
            continue;
          }

          // Tiled Tile Animation Editor data: remember tiles carrying an
          // animation so main.ts can step their frames (duration in ms).
          const animDef = (s.ts.tiles ?? []).find(
            (tl) => tl.id === s.frame && tl.animation && tl.animation.length > 1
          );
          // ROW-STRIP BAKE: static, tile-sized, non-door tiles become
          // pixels in this row's strip instead of live objects. Big
          // (oversized), animated, and Doors/DoorsOpen tiles stay live
          // (they need runtime frame swaps / hide toggles / spill
          // across rows).
          if (!isDoors && !isDoorsOpen && !big && !animDef) {
            const d = gidToDrawable(gid);
            if (d) {
              const c2 = stripCtxs[y];
              c2.save();
              c2.translate(x * tile, 0);
              if (flags === 1) { c2.scale(-1, 1); c2.translate(-tile, 0); }
              else if (flags === 2) { c2.scale(1, -1); c2.translate(0, -tile); }
              else if (flags === 3) { c2.scale(-1, -1); c2.translate(-tile, -tile); }
              // same in-cell diagonal semantics as the floor bake above
              // (strip tiles are always tile-sized, no oversized case)
              else if (flags === 4) { c2.rotate(Math.PI / 2); c2.scale(1, -1); }
              else if (flags === 5) { c2.translate(tile, 0); c2.rotate(Math.PI / 2); }
              else if (flags === 6) { c2.translate(0, tile); c2.rotate(-Math.PI / 2); }
              else if (flags === 7) { c2.translate(tile, tile); c2.scale(1, -1); c2.rotate(Math.PI / 2); }
              c2.drawImage(d.src, d.sx, d.sy, d.sw, d.sh, 0, 0, d.sw, d.sh);
              c2.restore();
              stripAny[y] = true;
            }
            continue;
          }

          const comps: any[] = [
            k.pos(px, py),
            k.anchor("center"),
            k.sprite(s.name, { frame: s.frame }),
          ];
          // DEPTH: one uniform rule — every non-floor tile layer draws
          // at z = the tile's bottom edge. The renderer z-sorts these
          // against characters (whose z is their feet position): north
          // of furniture = behind it, south = in front of it.
          const tileZ = (y + 1) * tile;
          comps.push(k.z(tileZ));
          switch (flags) {
            case 1: comps.push(k.scale(-1, 1)); break;               // H
            case 2: comps.push(k.scale(1, -1)); break;               // V
            case 3: comps.push(k.scale(-1, -1)); break;             // H|V
            case 4: comps.push(k.rotate(90), k.scale(1, -1)); break; // D (transpose)
            case 5: comps.push(k.rotate(90)); break;                // D|H
            case 6: comps.push(k.rotate(270)); break;              // D|V
            case 7: comps.push(k.rotate(90), k.scale(-1, 1)); break; // D|H|V
          }
          const go = k.add(comps);
          if (animDef && animDef.animation) {
            animatedTiles.push({
              obj: go,
              frames: animDef.animation.map((f) => f.tileid),
              durations: animDef.animation.map((f) => f.duration),
              tx: x,
              ty: y,
              w: s.ts.tilewidth,
              h: s.ts.tileheight,
            });
          }
          // Door tiles keep live handles so the game can swap them;
          // DoorsOpen art stays hidden until a door opens (`.hidden`
          // must be assigned after creation, not as a component).
          if (isDoors) {
            (tilesByLayer.Doors ??= []).push({ x: x * tile + tile / 2, y: y * tile + tile / 2, tx: x, ty: y, w: s.ts.tilewidth, h: s.ts.tileheight, name: s.name, frame: s.frame, obj: go });
          } else if (isDoorsOpen) {
            go.hidden = true;
            (tilesByLayer.DoorsOpen ??= []).push({ x: x * tile + tile / 2, y: y * tile + tile / 2, tx: x, ty: y, w: s.ts.tilewidth, h: s.ts.tileheight, name: s.name, frame: s.frame, obj: go });
          }
        }
      }
    } else if (layer.type === "objectgroup" && layer.objects) {
      for (const o of layer.objects) {
        objects.push({ name: o.name, x: o.x, y: o.y, width: o.width || 0, height: o.height || 0 });
      }
    }
  }

  // the baked floor: ONE sprite under everything (z far below zero)
  if (bakedAny) {
    await k.loadSprite("hq-floor-baked", bake.toDataURL("image/png"));
    k.add([
      k.pos(0, 0),
      k.anchor("topleft"),
      k.sprite("hq-floor-baked"),
      k.z(-1000000),
    ]);
  }

  // the baked row strips: one thin sprite per non-empty row, at (the
  // row's bottom edge minus a hair) — just below any LIVE object at
  // the same row (door art, animated tiles draw on top of the strip),
  // and still above the previous row's strip, so the player's feet
  // keep sorting between rows exactly like the old per-tile z did.
  for (let y = 0; y < mapH; y++) {
    if (!stripAny[y]) continue;
    const name = "hq-row-" + y;
    await k.loadSprite(name, strips[y].toDataURL("image/png"));
    k.add([
      k.pos(0, y * tile),
      k.anchor("topleft"),
      k.sprite(name),
      k.z((y + 1) * tile - 0.001),
    ]);
  }

  const spawnObj = objects.find((o) => o.name === "player-spawn");
  if (!spawnObj) throw new Error("Map missing 'player-spawn' object");

  return {
    tile,
    mapW,
    mapH,
    solid,
    spawn: {
      // a 16x16 spawn object covers a cell: feet go at its bottom edge
      x: spawnObj.x,
      y: spawnObj.y + (spawnObj.height || 0),
    },
    objects,
    tilesByLayer,
    animatedTiles,
  };
}

