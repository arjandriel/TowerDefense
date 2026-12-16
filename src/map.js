import { CONFIG } from './config.js';

// Tile kinds (spec section 3)
export const TILE = {
  BUILDABLE: 'buildable',
  PATH: 'path',
  BASE: 'base',
  SPAWN: 'spawn',
};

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

  /** Draw the map onto a canvas context. */
  draw(ctx) {
    const { TILE_SIZE: T } = CONFIG;
    const { COLORS: C } = CONFIG;

    // Background
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, CONFIG.GRID_W * T, CONFIG.GRID_H * T);

    // Tiles
    for (let y = 0; y < CONFIG.GRID_H; y++) {
      for (let x = 0; x < CONFIG.GRID_W; x++) {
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
          ctx.fillStyle = C.base;
          ctx.fillRect(x * T, y * T, T, T);
        }
        // Faint grid lines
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
 * Generate a route from spawn to base as alternating horizontal and vertical
 * segments through jittered waypoints, then rasterize it to tiles.
 *
 * Guarantees:
 *  - The base tile is the LAST tile of the route, exactly once (routes never
 *    walk through the base mid-path).
 *  - Every path tile keeps at least one free tile between it and any other
 *    path tile (4-directional neighbors must be buildable), so there is
 *    always room to place towers — except inside BASE_SHARE_RADIUS tiles of
 *    the base, where routes converge (spec section 3: "except near the base").
 *  - No self-intersection and no overlap with other routes.
 *
 * Returns { tiles } or null if the route is invalid/degenerate (caller retries).
 */
export function buildRoute(spawn, base, occupied, rng) {
  const BASE_SHARE_RADIUS = 3;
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

  const points = [{ ...spawn }];
  const MAX_SEGMENTS = 6;

  while (points.length <= MAX_SEGMENTS) {
    const last = points[points.length - 1];
    if (last.x === base.x && last.y === base.y) break;

    if (rng() < 0.5) {
      // Horizontal move: advance toward base.x — never past it, never back.
      // (x is monotonically non-decreasing for the whole route.)
      const targetX = randInt(rng, Math.min(base.x, last.x + 5), base.x);
      points.push({ x: targetX, y: last.y });
    } else {
      // Vertical move: jitter to a random row. When already on the base's
      // column, only move toward the base's row — this prevents the path
      // from walking THROUGH the base tile and coming back.
      let targetY = randInt(rng, 1, CONFIG.GRID_H - 2);
      if (last.x === base.x) {
        targetY = randInt(rng, Math.min(last.y, base.y), Math.max(last.y, base.y));
      }
      points.push({ x: last.x, y: targetY });
    }
  }
  // Make sure we finish at the base
  const lastPoint = points[points.length - 1];
  if (lastPoint.x !== base.x || lastPoint.y !== base.y) {
    points.push({ ...base });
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
  return { tiles };
}

/**
 * Generate a random map: 1-3 routes from left-edge spawns to a base on the
 * right side. Retries up to maxAttempts, then falls back to a straight path.
 */
export function generateMap(rng = Math.random, maxAttempts = 50) {
  const base = { x: CONFIG.GRID_W - 1, y: randInt(rng, 2, CONFIG.GRID_H - 3) };

  let best = null;
  let bestCount = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const pathCount = randInt(rng, 1, 3); // spec: 1 to 3 routes
    const occupied = new Set();
    const spawns = [];
    const paths = [];
    let ok = true;

    // Distinct spawn rows on the left edge, kept at least 2 apart so no
    // spawn tile touches another spawn tile.
    const rows = [];
    let guard = 0;
    while (rows.length < pathCount && guard++ < 100) {
      const y = randInt(rng, 1, CONFIG.GRID_H - 2);
      if (!rows.some((r) => Math.abs(r - y) <= 1)) rows.push(y);
    }
    if (rows.length < pathCount) { ok = false; continue; }

    for (const sy of rows) {
      const spawn = { x: 0, y: sy };
      const route = buildRoute(spawn, base, occupied, rng);
      if (!route) { ok = false; break; }
      spawns.push(spawn);
      paths.push(route.tiles);
      // Spacing: keep spawn tiles away from other routes too.
      for (const t of route.tiles) occupied.add(`${t.x},${t.y}`);
    }

    if (ok) {
      if (paths.length > bestCount) {
        best = { spawns, paths };
        bestCount = paths.length;
        if (paths.length === 3) break; // best possible
      }
    }
  }

  // Fallback: one straight horizontal path (never fails)
  if (!best) {
    const sy = Math.floor(CONFIG.GRID_H / 2);
    const spawn = { x: 0, y: sy };
    const tiles = [{ ...spawn }];
    for (let x = 1; x < CONFIG.GRID_W; x++) tiles.push({ x, y: sy });
    best = { spawns: [spawn], paths: [tiles] };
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
  grid[base.y][base.x] = TILE.BASE;

  return new GameMap(grid, best.spawns, base, best.paths);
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