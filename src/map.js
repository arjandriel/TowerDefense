import { CONFIG } from './config.js';
import { meta } from './meta.js';

// Tile kinds (spec section 3)
export const TILE = {
  BUILDABLE: 'buildable',
  PATH: 'path',
  BASE: 'base',
  SPAWN: 'spawn',
};

// Base tile color follows the base's remaining HP (issue #31): green at
// full, amber at half, red at empty — the same palette as the HP bar.
const BASE_HP_STOPS = [
  { at: 0.0, hex: '#d84a4a' },
  { at: 0.5, hex: '#d8a24a' },
  { at: 1.0, hex: '#3f8f5f' },
];

const hexToRgb = (hex) => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];

/** Interpolated base color for an HP fraction in [0, 1]. */
function baseHpColor(frac) {
  const f = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 1));
  for (let i = 1; i < BASE_HP_STOPS.length; i++) {
    if (f <= BASE_HP_STOPS[i].at) {
      const a = BASE_HP_STOPS[i - 1];
      const b = BASE_HP_STOPS[i];
      const t = (f - a.at) / (b.at - a.at);
      const ca = hexToRgb(a.hex);
      const cb = hexToRgb(b.hex);
      const c = ca.map((v, j) => Math.round(v + (cb[j] - v) * t));
      return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
    }
  }
  return BASE_HP_STOPS[BASE_HP_STOPS.length - 1].hex;
}

/** Trace a regular polygon onto the path (the base "keep" shape, issue #36). */
function polyPath(ctx, cx, cy, r, sides, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * The map: a GRID_W x GRID_H grid of tiles.
 * Holds spawns (1-3), the base tile, and each path as an ordered list of
 * tile coordinates enemies walk along.
 */
export class GameMap {
  constructor(grid, spawns, base, paths) {
    this.grid = grid;      // 2D array [y][x] of TILE values
    this.spawns = spawns;  // [{x, y}, ...] — 1 to 3 spawn tiles
    this.base = base;      // {x, y} — base tile
    this.paths = paths;    // [[{x, y}, ...], ...] — ordered walk per route
  }

  tileAt(x, y) {
    if (x < 0 || y < 0 || x >= CONFIG.GRID_W || y >= CONFIG.GRID_H) return null;
    return this.grid[y][x];
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < CONFIG.GRID_W && y < CONFIG.GRID_H;
  }

  /** True if a tower can be placed on this tile. */
  canBuildAt(x, y) {
    return this.tileAt(x, y) === TILE.BUILDABLE;
  }

  /** Draw the map onto a canvas context. `baseHpFrac` (0..1) tints the base
   *  tile with the base's remaining life (issue #31); defaults to full. */
  draw(ctx, baseHpFrac = 1) {
    const { TILE_SIZE: T } = CONFIG;
    const { COLORS: C } = CONFIG;

    // Background
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, CONFIG.GRID_W * T, CONFIG.GRID_H * T);

    // Tiles — iterate the grid's OWN dimensions: the runtime CONFIG size can
    // transiently differ from this map's (e.g. a saved map with a different
    // board size shown behind the resume overlay, issue #35).
    for (let y = 0; y < this.grid.length; y++) {
      for (let x = 0; x < this.grid[y].length; x++) {
        const kind = this.grid[y][x];
        if (kind === TILE.BUILDABLE) {
          // Checker pattern so free tiles read clearly
          ctx.fillStyle = (x + y) % 2 === 0 ? C.buildable : C.buildableAlt;
          ctx.fillRect(x * T, y * T, T, T);
        } else if (kind === TILE.PATH) {
          ctx.fillStyle = C.path;
          ctx.fillRect(x * T, y * T, T, T);
        } else if (kind === TILE.SPAWN) {
          ctx.fillStyle = C.spawn;
          ctx.fillRect(x * T, y * T, T, T);
        } else if (kind === TILE.BASE) {
          // The base is a shaped "keep" — a flat-top octagon with an inner
          // ring — instead of a flat box (issue #36). The octagon was chosen
          // because every other regular shape is already used by a tower or
          // enemy (square/diamond/hexagon/circle/triangle). The fill still
          // tracks the base's remaining HP (issue #33).
          const cx = x * T + T / 2;
          const cy = y * T + T / 2;
          ctx.fillStyle = baseHpColor(baseHpFrac);
          polyPath(ctx, cx, cy, T / 2 - 2, 8, Math.PI / 8);
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = '#0d1420';
          ctx.stroke();
          ctx.strokeStyle = 'rgba(13, 20, 32, 0.45)';
          polyPath(ctx, cx, cy, T / 2 - 8, 8, Math.PI / 8);
          ctx.stroke();
        }
        // Faint grid lines. Explicit 1px: the canvas context keeps lineWidth
        // between frames, so splash/frost rings would otherwise thicken these.
        ctx.lineWidth = 1;
        ctx.strokeStyle = C.gridLine;
        ctx.strokeRect(x * T + 0.5, y * T + 0.5, T, T);
      }
    }
  }
}

// --- Procedural generation (spec section 3) ----------------------------------

const randInt = (rng, min, max) => Math.floor(rng() * (max - min + 1)) + min;

/**
 * Straight horizontal/vertical walk between two tile points, inclusive.
 */
function lineTiles(a, b) {
  const tiles = [];
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  let x = a.x, y = a.y;
  while (x !== b.x || y !== b.y) {
    if (x !== b.x) x += dx;
    else y += dy;
    tiles.push({ x, y });
  }
  return tiles;
}

/**
 * Count direction changes (corners) along an axis-aligned waypoint chain.
 * Zero-length segments are ignored.
 */
function countCorners(points) {
  let corners = 0;
  let prevDir = null;
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    if (dx === 0 && dy === 0) continue;
    const dir = dx !== 0 ? 'H' : 'V';
    if (prevDir && dir !== prevDir) corners++;
    prevDir = dir;
  }
  return corners;
}

/**
 * Generate a route from spawn to base as a SERPENTINE: strictly alternating
 * segments along the route's progress axis and the cross axis, so every
 * route gets real corners instead of one long straight shot.
 *
 * `prog` is the axis the route advances along (0 = x, 1 = y — issue #27:
 * routes may flow left↔right or top↔bottom; the other axis is used for the
 * jitter). All guarantees below are coordinate-agnostic and hold for any
 * prog/direction combination.
 *
 * Guarantees:
 *  - Minimum 4 corners per route (MIN_CORNERS); routes with fewer are
 *    rejected and the caller retries with a fresh layout.
 *  - The base tile is the LAST tile of the route, exactly once (routes never
 *    walk through the base mid-path).
 *  - Every path tile keeps at least one free tile between it and any other
 *    path tile (4-directional neighbors must be buildable), so there is
 *    always room to place towers — except inside BASE_SHARE_RADIUS tiles of
 *    the base, where routes converge (spec section 3: "except near the base").
 *  - No self-intersection and no overlap with other routes.
 *
 * Segment rules that make the serpentine work:
 *  - Progress runs are 4-8 tiles and never pass the base's coordinate on the
 *    progress axis, so progress lines never repeat within a route.
 *  - Cross-axis jitter is 2-4 tiles, so runs never stack back-to-back and
 *    every progress↔jitter transition is a genuine corner.
 *  - Runs stay compact (routes average ~30 tiles) so three routes can fit
 *    on the grid while honoring the spacing guarantee.
 *  - On the base's progress coordinate the route only slides toward the base
 *    on the cross axis, ending exactly at the base tile.
 *
 * Returns { tiles } or null if the route is invalid/degenerate (caller retries).
 */
export function buildRoute(spawn, base, occupied, rng, prog = 0) {
  const BASE_SHARE_RADIUS = 3;
  const MIN_CORNERS = 4;
  // Waypoint guard: long minimum routes (issue #35: 35-65 tiles) need many
  // small jitter segments to fit a short spawn→base span, so the cap scales
  // with the minimum length instead of a flat 20.
  const MAX_POINTS = 20 + Math.ceil((CONFIG.MIN_PATH_LENGTH - 8) / 4) +
    CONFIG.MIN_PATH_LENGTH_PER_BOARD_LEVEL * (meta.levels.boardSize || 0);
  const HOOK_CHANCE = 0.45; // chance the final approach hooks around the base
  const AX = ['x', 'y'];
  const progName = AX[prog];
  const crossName = AX[1 - prog];
  const crossExtent = prog === 0 ? CONFIG.GRID_H : CONFIG.GRID_W;
  const nearBase = (t) =>
    Math.abs(t.x - base.x) + Math.abs(t.y - base.y) <= BASE_SHARE_RADIUS;
  const key = (t) => `${t.x},${t.y}`;
  const NEIGHBORS = [
    { dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 },
  ];

  // The spawn tile must not touch any already-occupied tile (another route
  // or its spawn), so every spawn keeps a buildable neighbor too.
  if (occupied.has(key(spawn))) return null;
  for (const { dx, dy } of NEIGHBORS) {
    const n = { x: spawn.x + dx, y: spawn.y + dy };
    if (n.x < 0 || n.y < 0 || n.x >= CONFIG.GRID_W || n.y >= CONFIG.GRID_H) continue;
    if (occupied.has(key(n))) return null;
  }

  // Progress direction along the route axis: from spawn toward base
  // (negative for right→left / bottom→top flows).
  const dirP = Math.sign(base[progName] - spawn[progName]) || 1;

  const points = [{ ...spawn }];
  let alongProg = rng() < 0.5; // first segment random, then strictly alternate

  for (let guard = 0; guard < MAX_POINTS; guard++) {
    const last = points[points.length - 1];

    // On the base's progress coordinate: finish the route. Usually a plain
    // slide to the base's cross coordinate; sometimes (issue #27 follow-up)
    // a hook around the base instead: step one tile past the base on the
    // progress axis, cross to a tile short of the base's cross coordinate,
    // step back — the path curls around the base's side before entering it.
    if (last[progName] === base[progName]) {
      if (last[crossName] === base[crossName]) break;
      const d = Math.sign(base[crossName] - last[crossName]);
      const slide = Math.abs(base[crossName] - last[crossName]);
      const progExtent = prog === 0 ? CONFIG.GRID_W : CONFIG.GRID_H;
      const pastProg = base[progName] + dirP;
      const canHook =
        slide >= 4 && pastProg >= 0 && pastProg < progExtent && rng() < HOOK_CHANCE;
      if (canHook) {
        const a = { ...last };
        a[progName] = pastProg; // step past the base's progress line
        points.push(a);
        const b = { ...a };
        b[crossName] = base[crossName] - d; // cross to a tile short of the base
        points.push(b);
        const c = { ...b };
        c[progName] = base[progName]; // step back onto the base's line
        points.push(c);
      }
      points.push({ ...base });
      break;
    }

    if (alongProg) {
      const room = (base[progName] - last[progName]) * dirP; // never advance past the base
      if (room >= 4) {
        const len = randInt(rng, 4, Math.min(8, room));
        const np = { ...last };
        np[progName] = last[progName] + len * dirP;
        points.push(np);
      } else if (countCorners(points) >= MIN_CORNERS) {
        // Too little room left for a proper run: finish with a short
        // approach to the base (only legal once we have enough corners).
        points.push({ ...base });
        break;
      } else {
        return null; // can't reach 4+ corners this way — retry
      }
      alongProg = false;
    } else {
      // Cross-axis jitter: 2-4 tiles, so runs never stack back-to-back and
      // routes stay compact.
      const d = randInt(rng, 2, 4) * (rng() < 0.5 ? -1 : 1);
      let target = last[crossName] + d;
      if (target < 1 || target > crossExtent - 2) {
        target = last[crossName] - d; // flip direction
        if (target < 1 || target > crossExtent - 2) return null;
      }
      const np = { ...last };
      np[crossName] = target;
      points.push(np);
      alongProg = true;
    }
  }

  // Rasterize: walk tile by tile between consecutive waypoints.
  const seen = new Set();
  const tiles = [{ ...spawn }]; // enemies visibly start ON the spawn tile
  seen.add(key(spawn));
  for (let i = 0; i < points.length - 1; i++) {
    const seg = lineTiles(points[i], points[i + 1]);
    for (const t of seg) {
      if (nearBase(t)) {
        tiles.push(t); // shared convergence zone: always allowed
        continue;
      }
      const k = key(t);
      if (seen.has(k) || occupied.has(k)) return null; // loop or collision

      // Spacing: no other path tile may touch this one 4-directionally
      // (except the tile we just walked from), so every path tile always
      // has a buildable neighbor somewhere.
      const prev = tiles[tiles.length - 1];
      for (const { dx, dy } of NEIGHBORS) {
        const n = { x: t.x + dx, y: t.y + dy };
        if (nearBase(n)) continue;
        if (n.x === prev.x && n.y === prev.y) continue;
        if (seen.has(key(n)) || occupied.has(key(n))) return null;
      }

      seen.add(k);
      tiles.push(t);
    }
  }

  // Safety net: base must be the final tile, appearing exactly once.
  const lastTile = tiles[tiles.length - 1];
  if (lastTile.x !== base.x || lastTile.y !== base.y) return null;
  let baseCount = 0;
  for (const t of tiles) {
    if (t.x === base.x && t.y === base.y) baseCount++;
  }
  if (baseCount !== 1) return null;

  if (tiles.length < 8) return null; // degenerate (too short)

  // Minimum route length (issue #35): every route must be at least
  // MIN_PATH_LENGTH tiles; each Board size upgrade level adds 3 more.
  const minLen = CONFIG.MIN_PATH_LENGTH +
    CONFIG.MIN_PATH_LENGTH_PER_BOARD_LEVEL * (meta.levels.boardSize || 0);
  if (tiles.length < minLen) return null;

  // Corner gate: count direction changes along the walked tiles; routes
  // with fewer than MIN_CORNERS corners are rejected (caller retries).
  if (countCorners(tiles) < MIN_CORNERS) return null;

  return { tiles };
}

/**
 * Best-effort map: `attempts` rounds of random placement, keeping the
 * attempt with the most routes. The base sits anywhere with a margin and
 * each spawn is sampled anywhere on the grid, well away from the base —
 * starts and ends do NOT have to be on edges (issue #27 follow-up). Each
 * route advances along whichever axis has the larger spawn→base span.
 */
function generateBest(rng, maxAttempts) {
  let best = null;
  let bestCount = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    // Base: anywhere with a 2-tile margin (keeps the convergence zone and
    // the hook-around approach inside the grid).
    const base = {
      x: randInt(rng, 2, CONFIG.GRID_W - 3),
      y: randInt(rng, 2, CONFIG.GRID_H - 3),
    };

    const pathCount = randInt(rng, 1, 3); // spec: 1 to 3 routes
    const occupied = new Set();
    const spawns = [];
    const paths = [];

    for (let n = 0; n < pathCount; n++) {
      // Sample a spawn: anywhere on the grid, >= 10 tiles (Manhattan) from
      // the base so routes have room to be serpentine, and >= 2 from the
      // spawns already accepted so they never touch.
      let spawn = null;
      for (let tries = 0; tries < 12 && spawn === null; tries++) {
        const cand = {
          x: randInt(rng, 0, CONFIG.GRID_W - 1),
          y: randInt(rng, 0, CONFIG.GRID_H - 1),
        };
        if (Math.abs(cand.x - base.x) + Math.abs(cand.y - base.y) < 10) continue;
        if (spawns.some((sp) => Math.abs(sp.x - cand.x) + Math.abs(sp.y - cand.y) < 2)) continue;
        spawn = cand;
      }
      if (spawn === null) continue; // no legal spot this round — fewer routes

      // Advance along whichever axis has the larger span (ties flip a coin).
      const dx = Math.abs(base.x - spawn.x);
      const dy = Math.abs(base.y - spawn.y);
      const prog = dx > dy ? 0 : dx < dy ? 1 : randInt(rng, 0, 1);

      // Retry with fresh dice rolls: one bad draw shouldn't kill the spawn.
      let route = null;
      for (let tries = 0; tries < 8 && route === null; tries++) {
        route = buildRoute(spawn, base, occupied, rng, prog);
      }
      if (route === null) continue; // this spot is blocked — try another
      spawns.push(spawn);
      paths.push(route.tiles);
      // Spacing: keep spawn tiles away from other routes too.
      for (const t of route.tiles) occupied.add(`${t.x},${t.y}`);
    }

    // Partial maps are fine: more routes is always better, and 1 route is
    // better than throwing the attempt away (and better than the fallback).
    if (paths.length > bestCount) {
      best = { spawns, paths, base };
      bestCount = paths.length;
      if (paths.length === 3) break; // best possible
    }
  }
  return best;
}

/**
 * Generate a random map: 1-3 serpentine routes between random placements —
 * the base sits anywhere (with margins) and the spawns anywhere far enough
 * away; they do not need to be on edges (issue #27 + follow-up). Final
 * approaches sometimes hook around the base instead of sliding straight in.
 * Falls back to a fixed horizontal serpentine if every attempt fails.
 */
export function generateMap(rng = Math.random, maxAttempts = 50) {
  let best = generateBest(rng, maxAttempts);

  // Fallback: a fixed horizontal serpentine (never fails). Its rows (1/7/13)
  // and columns (4/9/14/19/23) are all >= 2 tiles apart, so it satisfies the
  // spacing rules by construction, and it has 9 corners.
  if (!best) {
    const base = { x: CONFIG.GRID_W - 1, y: Math.floor(CONFIG.GRID_H / 2) };
    const spawn = { x: 0, y: 1 };
    const stops = [
      { x: 4, y: 1 }, { x: 4, y: 7 }, { x: 9, y: 7 }, { x: 9, y: 13 },
      { x: 14, y: 13 }, { x: 14, y: 7 }, { x: 19, y: 7 }, { x: 19, y: 1 },
      { x: CONFIG.GRID_W - 1, y: 1 },
      { ...base },
    ];
    const tiles = [{ ...spawn }];
    let prev = spawn;
    for (const stop of stops) {
      for (const t of lineTiles(prev, stop)) tiles.push(t);
      prev = stop;
    }
    best = { spawns: [spawn], base, paths: [tiles] };
  }

  // Build the tile grid from the chosen paths
  const grid = Array.from({ length: CONFIG.GRID_H }, () =>
    Array.from({ length: CONFIG.GRID_W }, () => TILE.BUILDABLE)
  );
  const occupiedKeys = new Set();
  for (const tiles of best.paths) {
    for (const t of tiles) grid[t.y][t.x] = TILE.PATH;
  }
  for (const s of best.spawns) grid[s.y][s.x] = TILE.SPAWN;
  grid[best.base.y][best.base.x] = TILE.BASE;

  return new GameMap(grid, best.spawns, best.base, best.paths);
}

/**
 * Rebuild a GameMap from serialized save data (spec section 9). The grid is
 * derived from paths/spawns/base exactly like generateMap() does; the caller
 * (save.js) validates the data first.
 */
export function mapFromData({ spawns, base, paths }) {
  const grid = Array.from({ length: CONFIG.GRID_H }, () =>
    Array.from({ length: CONFIG.GRID_W }, () => TILE.BUILDABLE)
  );
  for (const tiles of paths) {
    for (const t of tiles) grid[t.y][t.x] = TILE.PATH;
  }
  for (const s of spawns) grid[s.y][s.x] = TILE.SPAWN;
  grid[base.y][base.x] = TILE.BASE;

  return new GameMap(grid, spawns, base, paths);
}

/**
 * Hand-authored layout, kept for debugging/save compatibility.
 * M1 used this; M2+ uses generateMap().
 */
export function createHandmadeMap() {
  const grid = Array.from({ length: CONFIG.GRID_H }, () =>
    Array.from({ length: CONFIG.GRID_W }, () => TILE.BUILDABLE)
  );

  const path1 = [];
  const path2 = [];
  const midY = Math.floor(CONFIG.GRID_H / 2);

  // Two gentle S-curves meeting at the base
  for (let x = 1; x < CONFIG.GRID_W; x++) {
    const wave = Math.round(Math.sin(x / 3) * 2);
    path1.push({ x, y: Math.max(0, Math.min(CONFIG.GRID_H - 1, midY - 3 + wave)) });
    path2.push({ x, y: Math.max(0, Math.min(CONFIG.GRID_H - 1, midY + 3 + wave)) });
  }

  const spawns = [{ x: 0, y: path1[0].y }, { x: 0, y: path2[0].y }];
  const base = { x: CONFIG.GRID_W - 1, y: path1[path1.length - 1].y };

  for (const t of [...path1, ...path2]) grid[t.y][t.x] = TILE.PATH;
  for (const s of spawns) grid[s.y][s.x] = TILE.SPAWN;
  grid[base.y][base.x] = TILE.BASE;

  return new GameMap(grid, spawns, base, [path1, path2]);
}