// Map generator invariant checker (issue #27 companion tool).
// Generates maps across many seeds and verifies every guarantee the
// generator promises (spec section 3), then reports the orientation mix.
//
//   node tools/map-check.mjs [maps] [seed]
//
// Exit code 1 when any invariant is violated — run it after any change to
// map.js, the same way the balance sim guards config.js tuning.

import { CONFIG } from '../src/config.js';
import { generateMap, TILE } from '../src/map.js';

const count = Number(process.argv[2] || 300);
const seed0 = Number(process.argv[3] || 1);

// Deterministic PRNG (mulberry32), same as the balance sim.
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE_SHARE_RADIUS = 3; // must match buildRoute
const NEIGHBORS = [{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 }];
const key = (t) => `${t.x},${t.y}`;
const nearBase = (b, t) => Math.abs(t.x - b.x) + Math.abs(t.y - b.y) <= BASE_SHARE_RADIUS;

function corners(tiles) {
  let c = 0, prev = null;
  for (let i = 1; i < tiles.length; i++) {
    const dx = tiles[i].x - tiles[i - 1].x;
    const dy = tiles[i].y - tiles[i - 1].y;
    if (dx === 0 && dy === 0) continue;
    const dir = dx !== 0 ? 'H' : 'V';
    if (prev && dir !== prev) c++;
    prev = dir;
  }
  return c;
}

const problems = [];
const fail = (seed, msg) => problems.push(`seed ${seed}: ${msg}`);
const onEdge = (t) =>
  t.x === 0 || t.y === 0 || t.x === CONFIG.GRID_W - 1 || t.y === CONFIG.GRID_H - 1;
const inMargins = (t) =>
  t.x >= 2 && t.x <= CONFIG.GRID_W - 3 && t.y >= 2 && t.y <= CONFIG.GRID_H - 3;

let fallbacks = 0;
let interiorSpawns = 0, edgeSpawns = 0, interiorBases = 0, edgeBases = 0;
let distSum = 0, spawnCount = 0;
let hooks = 0, routesChecked = 0;
const routeCounts = [0, 0, 0, 0];
let totalLen = 0, totalRoutes = 0;

for (let i = 0; i < count; i++) {
  const seed = seed0 + i;
  const map = generateMap(makeRng(seed));
  const { spawns, base, paths } = map;

  // Fallback map signature (the fixed horizontal serpentine)
  if (spawns.length === 1 && spawns[0].x === 0 && spawns[0].y === 1 &&
      base.x === CONFIG.GRID_W - 1 && base.y === 8) {
    fallbacks++;
  }

  if (spawns.length < 1 || spawns.length > 3) fail(seed, `${spawns.length} spawns (want 1-3)`);
  // Placement rules (issue #27 follow-up: anywhere, not edge-locked)
  if (!inMargins(base)) fail(seed, `base ${base.x},${base.y} outside the 2-tile margins`);
  if (inMargins(base)) interiorBases++; else edgeBases++;

  // Spawns: in bounds, >= 10 from the base, >= 2 apart
  for (let a = 0; a < spawns.length; a++) {
    const s = spawns[a];
    if (s.x < 0 || s.y < 0 || s.x >= CONFIG.GRID_W || s.y >= CONFIG.GRID_H) {
      fail(seed, `spawn ${s.x},${s.y} out of bounds`);
    }
    const dist = Math.abs(s.x - base.x) + Math.abs(s.y - base.y);
    if (dist < 10) fail(seed, `spawn ${s.x},${s.y} only ${dist} from base (< 10)`);
    distSum += dist; spawnCount++;
    if (onEdge(s)) edgeSpawns++; else interiorSpawns++;
    for (let b = a + 1; b < spawns.length; b++) {
      const o = spawns[b];
      if (Math.abs(s.x - o.x) + Math.abs(s.y - o.y) < 2) {
        fail(seed, `spawns ${s.x},${s.y}/${o.x},${o.y} closer than 2`);
      }
    }
  }

  for (let r = 0; r < paths.length; r++) {
    const tiles = paths[r];
    // Base is the last tile, exactly once; route starts at a spawn
    const last = tiles[tiles.length - 1];
    if (last.x !== base.x || last.y !== base.y) fail(seed, `route ${r} does not end at the base`);
    let baseHits = 0;
    for (const t of tiles) if (t.x === base.x && t.y === base.y) baseHits++;
    if (baseHits !== 1) fail(seed, `route ${r} visits the base ${baseHits}x (want 1)`);
    if (!tiles.some((t) => spawns.some((s) => s.x === t.x && s.y === t.y))) {
      fail(seed, `route ${r} does not start at a spawn`);
    }
    if (tiles.length < 8) fail(seed, `route ${r} degenerate (${tiles.length} tiles)`);
    // Minimum route length (issue #35)
    if (tiles.length < CONFIG.MIN_PATH_LENGTH) {
      fail(seed, `route ${r} shorter than the ${CONFIG.MIN_PATH_LENGTH}-tile minimum (${tiles.length})`);
    }
    if (corners(tiles) < 4) fail(seed, `route ${r} has ${corners(tiles)} corners (< 4)`);
    // In bounds, no self-intersection (except inside the base convergence
    // zone, where routes are allowed to merge — spec section 3)
    const seen = new Set();
    for (const t of tiles) {
      if (seen.has(key(t)) && !nearBase(base, t)) {
        fail(seed, `route ${r} self-intersects at ${t.x},${t.y}`);
      }
      seen.add(key(t));
      if (t.x < 0 || t.y < 0 || t.x >= CONFIG.GRID_W || t.y >= CONFIG.GRID_H) {
        fail(seed, `route ${r} out of bounds at ${t.x},${t.y}`);
      }
    }
    // Hook statistic: a true hook has its two pre-base excursion tiles
    // (B and the A→B run) off BOTH the base's row and column; a straight
    // slide stays on the base's progress line.
    if (tiles.length >= 5) {
      routesChecked++;
      const p3 = tiles[tiles.length - 3];
      const p4 = tiles[tiles.length - 4];
      if (p3.x !== base.x && p3.y !== base.y && p4.x !== base.x && p4.y !== base.y) hooks++;
    }
    totalLen += tiles.length;
    totalRoutes++;
  }
  routeCounts[Math.min(3, paths.length)]++;

  // Spacing: two 4-adjacent path tiles must belong to the same route AND be
  // consecutive — or touch the base convergence zone (routes may merge there).
  const routeOf = new Map();
  paths.forEach((tiles, r) => { for (const t of tiles) routeOf.set(key(t), r); });
  for (let r = 0; r < paths.length; r++) {
    const tiles = paths[r];
    const indexOf = new Map(tiles.map((t, i) => [key(t), i]));
    for (let i = 0; i < tiles.length; i++) {
      for (const { dx, dy } of NEIGHBORS) {
        const n = { x: tiles[i].x + dx, y: tiles[i].y + dy };
        if (!routeOf.has(key(n))) continue;
        if (routeOf.get(key(n)) !== r) {
          if (!nearBase(base, tiles[i]) && !nearBase(base, n)) {
            fail(seed, `routes ${r}/${routeOf.get(key(n))} touch at ${tiles[i].x},${tiles[i].y}→${n.x},${n.y}`);
          }
          continue;
        }
        const consecutive = Math.abs(indexOf.get(key(n)) - i) === 1;
        if (!consecutive && !nearBase(base, tiles[i]) && !nearBase(base, n)) {
          fail(seed, `route ${r} touches non-consecutive tile at ${tiles[i].x},${tiles[i].y}→${n.x},${n.y}`);
        }
      }
    }
  }

  // Grid consistency: path/spawn/base tiles are marked as such
  for (const tiles of paths) {
    for (const t of tiles) {
      const v = map.grid[t.y][t.x];
      if (v !== TILE.PATH && v !== TILE.SPAWN && v !== TILE.BASE) {
        fail(seed, `grid missing path mark at ${t.x},${t.y}`);
      }
    }
  }
  for (const s of spawns) if (map.grid[s.y][s.x] !== TILE.SPAWN) fail(seed, `grid missing spawn mark at ${s.x},${s.y}`);
  if (map.grid[base.y][base.x] !== TILE.BASE) fail(seed, 'grid missing base mark');
}

const pct = (n) => `${Math.round((n / count) * 100)}%`;
console.log(`maps=${count} seeds=${seed0}..${seed0 + count - 1}`);
console.log(`routes: avg ${(totalRoutes / count).toFixed(2)}/map, avg length ${(totalLen / Math.max(1, totalRoutes)).toFixed(1)} tiles`);
console.log(`route count distribution: 0:${routeCounts[0]} 1:${routeCounts[1]} 2:${routeCounts[2]} 3:${routeCounts[3]}`);
console.log(`placements: spawns interior ${interiorSpawns}/${spawnCount} (edge ${edgeSpawns}), bases interior ${interiorBases}/${count} (edge ${edgeBases}), avg spawn→base dist ${(distSum / Math.max(1, spawnCount)).toFixed(1)}`);
console.log(`hook-around approaches: ${hooks}/${routesChecked} routes (${Math.round((hooks / Math.max(1, routesChecked)) * 100)}%)`);
console.log(`fallback maps: ${fallbacks} (${pct(fallbacks)})`);
if (problems.length) {
  console.log(`\nVIOLATIONS: ${problems.length}`);
  for (const p of problems.slice(0, 20)) console.log('  ' + p);
  process.exit(1);
} else {
  console.log('\nall invariants hold ✓');
}
