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
 * M1 holds a hand-authored layout; procedural generation lands in M2
 * behind the same interface (createMap()).
 */
export class GameMap {
  constructor(grid, spawns, base) {
    this.grid = grid;            // 2D array [y][x] of TILE values
    this.spawns = spawns;        // [{x, y}, ...] — 1 to 3 spawn tiles
    this.base = base;            // {x, y} — base tile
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

/**
 * Hand-authored layout for M1: two winding paths from the left edge
 * to the base on the right side. Replaced by procedural generation in M2.
 */
export function createHandmadeMap() {
  const grid = Array.from({ length: CONFIG.GRID_H }, () =>
    Array.from({ length: CONFIG.GRID_W }, () => TILE.BUILDABLE)
  );

  const paths = [
    // Path 1: upper route
    [
      [0, 3], [1, 3], [2, 3], [3, 3], [4, 3], [5, 3], [6, 3],
      [6, 4], [6, 5], [7, 5], [8, 5], [9, 5], [10, 5], [11, 5],
      [11, 6], [11, 7], [12, 7], [13, 7], [14, 7], [15, 7],
      [15, 8], [16, 8], [17, 8], [18, 8], [19, 8],
      [19, 9], [20, 9], [21, 9],
    ],
    // Path 2: lower route
    [
      [0, 12], [1, 12], [2, 12], [3, 12], [4, 12],
      [4, 11], [4, 10], [5, 10], [6, 10], [7, 10], [8, 10],
      [8, 9], [8, 8], [9, 8], [10, 8], [11, 8],
      [11, 9], [11, 10], [12, 10], [13, 10], [14, 10], [15, 10],
      [15, 11], [16, 11], [17, 11], [18, 11],
      [18, 10], [19, 10], [20, 10], [21, 10],
    ],
  ];

  const spawns = [];
  let base = null;

  for (const path of paths) {
    const [sx, sy] = path[0];
    spawns.push({ x: sx, y: sy });
    const [bx, by] = path[path.length - 1];
    if (base === null) base = { x: bx, y: by };

    for (const [x, y] of path) {
      if (x === 0 && y === sy) continue; // spawn tile keeps SPAWN kind
      grid[y][x] = TILE.PATH;
    }
  }

  grid[base.y][base.x] = TILE.BASE;
  for (const s of spawns) grid[s.y][s.x] = TILE.SPAWN;

  return new GameMap(grid, spawns, base);
}